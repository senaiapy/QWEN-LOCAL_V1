import importlib.util, threading, time, json, http.client, select, socket, struct, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('pulse', 'chat/pulse_llama.py')
relay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay)

def chunk(delta, finish=None, **extra):
    return {'object': 'chat.completion.chunk', 'choices': [{'index': 0, 'delta': delta, 'finish_reason': finish}], **extra}
STREAM_TIMINGS = {'cache_n': 5, 'prompt_n': 20, 'prompt_per_second': 250, 'predicted_n': 40, 'predicted_per_second': 20}
WHOLE_TIMINGS = {'cache_n': 0, 'prompt_n': 10, 'prompt_per_second': 300, 'predicted_n': 60, 'predicted_per_second': 30}
STREAM = [b'data: ' + json.dumps(c).encode() + b'\n\n' for c in (
    chunk({'reasoning_content': 'a'}), chunk({'content': 'b'}), chunk({}, 'stop', timings=STREAM_TIMINGS))] + [b'data: [DONE]\n\n']
# Con sangría para comprobar que una respuesta JSON de varias líneas se lee entera.
WHOLE = json.dumps({'object': 'chat.completion', 'timings': WHOLE_TIMINGS,
                    'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'b'}, 'finish_reason': 'stop'}]}, indent=1).encode()
LATE = json.dumps({'object': 'chat.completion', 'timings': {**WHOLE_TIMINGS, 'predicted_per_second': 99},
                   'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'tarde'}, 'finish_reason': 'stop'}]}).encode()
received = []
hangups = []

class Fake(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        received.append((body, self.headers.get('Origin')))
        request = json.loads(body)
        if request.get('slow'):
            # Un motor que tarda en contestar (está leyendo una petición larga). Anota si el relé le cuelga mientras tanto.
            start = time.monotonic()
            while time.monotonic() - start < request['slow']:
                try:
                    gone = select.select([self.connection], [], [], .05)[0] and not self.connection.recv(1, socket.MSG_PEEK)
                except OSError: gone = True
                if gone: return hangups.append(time.monotonic() - start)
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(LATE)))
            self.end_headers(); self.wfile.write(LATE)
            return
        self.send_response(200)
        if request.get('stream'):
            self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            try:
                for part in STREAM:
                    self.wfile.write(part); self.wfile.flush(); time.sleep(.55)
            except OSError: pass
        else:
            self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(WHOLE)))
            self.end_headers(); self.wfile.write(WHOLE)

def run(server):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
up = run(ThreadingHTTPServer(('127.0.0.1', 0), Fake))
server = run(ThreadingHTTPServer(('127.0.0.1', 0), relay.Relay))
server.backend_port = up.server_port
closed = socket.socket(); closed.bind(('127.0.0.1', 0)); dead_port = closed.getsockname()[1]; closed.close()
dead = run(ThreadingHTTPServer(('127.0.0.1', 0), relay.Relay))
dead.backend_port = dead_port
origin = f'http://127.0.0.1:{server.server_port}'

def call(method, path, body=None, headers=None, target=server):
    c = http.client.HTTPConnection('127.0.0.1', target.server_port)
    c.request(method, path, body, headers or {})
    r = c.getresponse()
    return r.status, r.read()
def status():
    code, body = call('GET', '/pulse/status')
    assert code == 200
    data = json.loads(body)
    assert data['service'] == 'AI Pulse'
    return data['request']
def body(stream, **extra):
    return json.dumps({'model': 'qwen4-35b-a3b', 'stream': stream, 'messages': [{'role': 'user', 'content': 'hola'}], **extra}).encode()
def raw(head, payload=b''):
    s = socket.create_connection(('127.0.0.1', server.server_port))
    s.sendall(head.replace(b'HOST', b'127.0.0.1:%d' % server.server_port) + payload)
    return s

# Página del chat y comprobaciones de origen
code, page = call('GET', '/chat')
assert code == 200 and '<title>Qwen · Chat local</title>' in page.decode()
assert call('GET', '/pulse/status', headers={'Host': 'evil.example'})[0] == 403
assert call('POST', '/v1/chat/completions', body(False), {'Origin': 'http://evil.example'})[0] == 403
assert status() is None
# Solo el chat puede enviar Origin, y solo a su propia ruta. Un cuerpo troceado o con una longitud ilegible se rechaza.
assert call('GET', '/props', headers={'Origin': origin})[0] == 403
assert call('POST', '/v1/completions', body(False), {'Origin': origin})[0] == 403
assert call('POST', '/v1/chat/completions', iter([body(False)]), {'Transfer-Encoding': 'chunked'})[0] == 411
s = raw(b'POST /v1/chat/completions HTTP/1.1\r\nHost: HOST\r\nContent-Length: abc\r\n\r\n')
assert s.recv(4096).startswith(b'HTTP/1.0 400'); s.close()
assert received == [] and status() is None

# Motor apagado
code, text = call('POST', '/v1/chat/completions', body(False), target=dead)
assert code == 502 and b'llama.cpp no disponible' in text

# Respuesta en streaming, con el Origin que envía el navegador desde la propia página
result = {}
worker = threading.Thread(target=lambda: result.update(zip(('code', 'data'), call('POST', '/v1/chat/completions', body(True), {'Origin': origin, 'Content-Type': 'application/json'}))))
worker.start(); time.sleep(.82)
r = status()
assert r['active'] and r['started'] and r['rate'] is None and r['model'] == 'qwen4-35b-a3b'
worker.join()
assert result['code'] == 200 and result['data'] == b''.join(STREAM)
assert received[-1] == (body(True), None)
r = status()
assert r['rate'] == 20 and r['inputRate'] == 250 and r['inputTokens'] == 25 and r['outputTokens'] == 40 and not r['active']

# Respuesta sin streaming
code, data = call('POST', '/v1/chat/completions', body(False))
assert code == 200 and data == WHOLE
r = status()
assert r['rate'] == 30 and r['inputRate'] == 300 and r['inputTokens'] == 10 and r['outputTokens'] == 60 and not r['active']

# El cliente corta a mitad de respuesta ("Detener")
s = socket.create_connection(('127.0.0.1', server.server_port))
payload = body(True)
s.sendall(b'POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nContent-Length: %d\r\n\r\n' % (server.server_port, len(payload)) + payload)
while b'data: ' not in s.recv(4096): pass
assert status()['active']
s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0)); s.close()
limit = time.monotonic() + 2
while status()['active'] and time.monotonic() < limit: time.sleep(.1)
r = status()
assert not r['active'] and r['rate'] == 30, r

# El cliente corta antes de que el motor empiece a responder (pegar un texto largo y pulsar "Detener").
# El relé tiene que colgarle al motor enseguida: si no, sigue trabajando con la GPU al máximo para nadie.
payload = body(False, slow=3)
s = raw(b'POST /v1/chat/completions HTTP/1.1\r\nHost: HOST\r\nContent-Length: %d\r\n\r\n' % len(payload), payload)
time.sleep(.3)
assert status()['active']
s.close()
limit = time.monotonic() + 1.5
while not hangups and time.monotonic() < limit: time.sleep(.05)
assert hangups and hangups[0] < 1.8, 'el motor no se enteró de que el cliente había cortado'
r = status()
assert not r['active'] and r['rate'] == 30, r

# Un motor lento con un cliente paciente sigue funcionando: vigilar al cliente no corta peticiones sanas.
code, data = call('POST', '/v1/chat/completions', body(False, slow=.6))
assert code == 200 and data == LATE and status()['rate'] == 99 and len(hangups) == 1

print('Relé de llama.cpp verificado')
up.shutdown(); server.shutdown(); dead.shutdown()
