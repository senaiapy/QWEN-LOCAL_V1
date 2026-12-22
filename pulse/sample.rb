require_relative 'sensors'
require 'json'
require 'net/http'

def read_endpoint(path, port = 8080)
  Net::HTTP.start('127.0.0.1', port, nil, nil, nil, nil, open_timeout: 0.3, read_timeout: 0.4) do |http|
    response = http.get(path)
    response.body if response.is_a?(Net::HTTPSuccess)
  end
rescue SystemCallError, IOError, Timeout::Error, Net::HTTPBadResponse
  nil
end

def metric(text, key)
  value = text.to_s[/^(?:llamacpp:|llamacpp_)#{Regexp.escape(key)}(?:\{[^}]*\})?\s+([0-9.eE+-]+)$/, 1]
  Float(value) if value
end

registry = `/usr/sbin/ioreg -r -c AGXAccelerator -d 1 -w 0`
stats = registry.lines.find { |line| line.include?('"PerformanceStatistics"') }.to_s
gpu = stats.scan(/"([^"]+)"\s*=\s*(\d+)/).to_h.transform_values(&:to_i)
vm = `/usr/bin/vm_stat`
page_size = vm[/page size of (\d+)/, 1].to_i
pages = vm.scan(/^"?([^":]+)"?:\s+(\d+)\./).to_h
used = ['Anonymous pages', 'Pages wired down', 'Pages occupied by compressor'].map { |k| pages[k]&.to_i }
models = read_endpoint('/v1/models')
begin
  model = JSON.parse(models || '{}').fetch('data', []).first&.fetch('id', nil)
rescue JSON::ParserError, TypeError, NoMethodError
  model = nil
end
metrics = read_endpoint('/metrics') if model
slots = begin
  JSON.parse(read_endpoint('/slots') || 'null') if model
rescue JSON::ParserError
  nil
end
counters = slots.map do |slot|
  next_token = slot['next_token']
  next_token = next_token.first if next_token.is_a?(Array)
  { id: slot['id'], task: slot['id_task'], active: slot['is_processing'], count: next_token && next_token['n_decoded'] }
end if slots.is_a?(Array)
context = slots.first && slots.first['n_ctx'] if slots.is_a?(Array)
def json_endpoint(path, port)
  JSON.parse(read_endpoint(path, port) || 'null')
rescue JSON::ParserError
  nil
end

all_temperatures = PulseSMC.temperatures
temperatures = all_temperatures.select { |k,_| k.start_with?('Tg') }.values
cpu_temperatures = all_temperatures.select { |k,_| k.start_with?('Tp') }.values
battery = `/usr/sbin/ioreg -r -c AppleSmartBattery -d 1 -w 0`
power_line = battery.lines.find { |line| line.include?('"PowerTelemetryData"') }
milliwatts = power_line.to_s[/"SystemLoad"\s*=\s*(\d+)/, 1]&.to_i
power = milliwatts / 1000.0 if milliwatts && milliwatts.between?(1, 350_000)
status = json_endpoint('/pulse/status', 11435)
relay = status.is_a?(Hash) && status['service'] == 'AI Pulse'
request = status['request'] if relay

gpu_file = File.join(__dir__, 'gpu.json')
device = File.exist?(gpu_file) ? JSON.parse(File.read(gpu_file)).fetch('SPDisplaysDataType', []).first : {}
device ||= {}
puts JSON.generate(chip: device['sppci_model'], cores: device['sppci_cores'], cpuTicks: PulseCPU.ticks, watts: power,
  cpuTemperature: cpu_temperatures.empty? ? nil : cpu_temperatures.sum / cpu_temperatures.size,
  cpuSensors: cpu_temperatures.size, relay: relay, request: request, context: context, time: Time.now.to_i, util: gpu['Device Utilization %'], gpuBytes: gpu['In use system memory'],
  ram: used.all? && page_size.positive? ? used.sum * page_size : nil,
  slots: counters, moment: Process.clock_gettime(Process::CLOCK_MONOTONIC), sensors: temperatures.size,
  temperature: temperatures.empty? ? gpu['Temperature(C)'] : temperatures.sum / temperatures.size, model: model, rate: metric(metrics, 'predicted_tokens_seconds'),
  running: metric(metrics, 'requests_processing'), metrics: !metrics.nil?)
