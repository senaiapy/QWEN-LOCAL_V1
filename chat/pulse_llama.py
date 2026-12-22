"""Loopback relay between the chat page, llama-server and the AI Pulse dashboard."""
import http.client
import json
import select
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from pathlib import Path

lock = threading.Lock()
sessions = {}
last = None
HOP = {'connection','keep-alive','proxy-connection','transfer-encoding','te','trailer','upgrade','host'}
TRACKED = ('/v1/chat/completions', '/v1/completions')

class Observation:
    def __init__(self, model):
        self.model = model
        self.started = False
        self.done = False
        self.rate = None
        self.input_rate = None
        self.input_tokens = None
        self.output_tokens = None

    def update(self, frame):
        choice = (frame.get('choices') or [{}])[0]
        delta = choice.get('delta') or {}
        message = choice.get('message') or {}
        if any((delta.get('content'), delta.get('reasoning_content'), choice.get('text'), message.get('content'))):
            self.started = True
        if choice.get('finish_reason') is not None:
            self.done = True
        # llama-server adds exact counts and rates to the final frame.
        timings = frame.get('timings')
        if timings:
            self.input_tokens = timings.get('prompt_n', 0) + timings.get('cache_n', 0)
            if timings.get('prompt_n'):
                self.input_rate = timings.get('prompt_per_second')
            if timings.get('predicted_n'):
                self.output_tokens = timings['predicted_n']
                self.rate = timings.get('predicted_per_second')

    def summary(self):
        return dict(model=self.model, rate=self.rate, inputRate=self.input_rate, inputTokens=self.input_tokens,
                    outputTokens=self.output_tokens, active=not self.done, started=self.started)

def watch(client, upstream, state):
    # Si el cliente cuelga ("Detener", pestaña cerrada) mientras llama.cpp sigue leyendo o generando, se corta
    # también la conexión con el motor. Así deja de trabajar en una respuesta que ya no espera nadie.
    while not state['finished']:
        try:
            if not select.select([client], [], [], .25)[0]: continue
            if client.recv(1, socket.MSG_PEEK): return  # llegaron más datos, no un cierre: se deja de vigilar
        except (OSError, ValueError): pass
        if state['finished']: return
        state['aborted'] = True
        try: upstream.sock.shutdown(socket.SHUT_RDWR)
        except (OSError, AttributeError): pass
        return

class Relay(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def request(self):
        global last
        host = self.headers.get('Host', '')
        port = self.server.server_port
        if host not in (f'localhost:{port}', f'127.0.0.1:{port}'):
            return self.send_error(403)
        if not self.path.startswith('/') or self.path.startswith('//'):
            return self.send_error(400)
        path = urlsplit(self.path).path
        origin = self.headers.get('Origin')
        if origin and not (origin == 'http://' + host and self.command == 'POST' and path == '/v1/chat/completions'):
            return self.send_error(403)
        if self.command in ('GET', 'HEAD') and path == '/chat':
            page = Path(__file__).with_name('chat.html').read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(page)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Frame-Options', 'DENY')
            self.end_headers()
            if self.command == 'GET': self.wfile.write(page)
            return
        if path == '/pulse/status':
            with lock:
                current = next(reversed(sessions.values()), None) if sessions else last
                data = json.dumps({'service':'AI Pulse', 'request':current.summary() if current else None}).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.headers.get('Transfer-Encoding'):
            return self.send_error(411)
        try: length = int(self.headers.get('Content-Length',0))
        except ValueError: return self.send_error(400)
        if not 0 <= length <= 128*1024*1024:
            return self.send_error(413)
        body = self.rfile.read(length)
        observed = None
        if self.command=='POST' and path in TRACKED:
            try:
                observed = Observation(json.loads(body).get('model'))
                with lock: sessions[id(self)] = observed
            except (ValueError,TypeError,AttributeError): pass
        conn = http.client.HTTPConnection('127.0.0.1',getattr(self.server,'backend_port',8080),timeout=3600)
        sent = False
        state = {'finished': False, 'aborted': False}
        try:
            headers = {k:v for k,v in self.headers.items() if k.lower() not in HOP and k.lower() != 'origin'}
            headers['Accept-Encoding']='identity'
            conn.request(self.command,self.path,body=body or None,headers=headers)
            threading.Thread(target=watch, args=(self.connection, conn, state), daemon=True).start()
            response=conn.getresponse()
            self.send_response(response.status)
            for k,v in response.getheaders():
                if k.lower() not in HOP: self.send_header(k,v)
            self.end_headers()
            sent=True
            if self.command=='HEAD': return
            if observed and response.status == 200 and response.getheader('Content-Type','').startswith('text/event-stream'):
                for line in response:
                    if line.startswith(b'data:'):
                        try:
                            frame=json.loads(line[5:])
                            with lock: observed.update(frame)
                        except (ValueError,TypeError,AttributeError): pass
                    self.wfile.write(line)
                    self.wfile.flush()
            elif observed and response.status == 200:
                data=response.read()
                try:
                    frame=json.loads(data)
                    with lock: observed.update(frame)
                except (ValueError,TypeError,AttributeError): pass
                self.wfile.write(data)
            else:
                while chunk := response.read1(65536):
                    self.wfile.write(chunk)
        except (OSError,http.client.HTTPException):
            if not sent and not state['aborted']:
                try: self.send_error(502,'llama.cpp no disponible')
                except OSError: pass
        finally:
            state['finished'] = True
            conn.close()
            if observed:
                with lock:
                    sessions.pop(id(self),None)
                    # Una petición cortada nunca llega a 'done': al colgarle al motor, su último fragmento no llega.
                    if observed.done and observed.rate is not None: last=observed

    do_GET=do_POST=do_HEAD=do_DELETE=do_PUT=request

if __name__=='__main__':
    ThreadingHTTPServer(('127.0.0.1',11435),Relay).serve_forever()
