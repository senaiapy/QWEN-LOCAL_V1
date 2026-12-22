require 'fiddle/import'

module PulseSMC
  extend Fiddle::Importer
  dlload '/System/Library/Frameworks/IOKit.framework/IOKit', Fiddle.dlopen(nil)
  extern 'void* IOServiceMatching(const char*)'
  extern 'unsigned int IOServiceGetMatchingService(unsigned int, void*)'
  extern 'int IOServiceOpen(unsigned int, unsigned int, unsigned int, void*)'
  extern 'int IOObjectRelease(unsigned int)'
  extern 'int IOServiceClose(unsigned int)'
  extern 'int IOConnectCallStructMethod(unsigned int, unsigned int, void*, size_t, void*, void*)'

  # AppleSMC's key-data structure is 80 bytes on arm64. Only read commands are used.
  def self.request(connection, key, command, size = 0)
    input = "\0" * 80
    input[0,4] = [key.unpack1('N')].pack('L')
    input[28,4] = [size].pack('L')
    input.setbyte(42, command)
    output = "\0" * 80
    status = IOConnectCallStructMethod(connection, 2, input, 80, output, [80].pack('J'))
    output if status.zero? && output.getbyte(40).zero?
  end

  def self.temperatures
    service = IOServiceGetMatchingService(0, IOServiceMatching('AppleSMC'))
    return {} if service.zero?
    port = [0].pack('L')
    task = Fiddle::Pointer.new(Fiddle::Handle::DEFAULT['mach_task_self_'])[0,4].unpack1('L')
    return {} unless IOServiceOpen(service, task, 0, port).zero?
    connection = port.unpack1('L')
    results = {}
    %w[Tg0U Tg0X Tg0d Tg0g Tg0j Tg1Y Tg1c Tg1g Tp00 Tp04 Tp08 Tp0C Tp0G Tp0K Tp0O Tp0R Tp0U Tp0X Tp0a Tp0d Tp0g Tp0j Tp0m Tp0p Tp0u Tp0y].each do |key|
      info = request(connection, key, 9)
      next unless info && info[32,4].unpack1('L') == 'flt '.unpack1('N') && info[28,4].unpack1('L') == 4
      data = request(connection, key, 5, 4)
      next unless data
      value = data[48,4].unpack1('e')
      results[key] = value if value.between?(1, 130)
    end
    results
  ensure
    IOServiceClose(connection) if connection
    IOObjectRelease(service) if service && !service.zero?
  end
end

module PulseCPU
  extend Fiddle::Importer
  dlload Fiddle.dlopen(nil)
  extern 'unsigned int mach_host_self()'
  extern 'int host_statistics(unsigned int, int, void*, void*)'
  extern 'int mach_port_deallocate(unsigned int, unsigned int)'

  def self.ticks
    host = mach_host_self()
    values = "\0" * 16
    return unless host_statistics(host, 3, values, [4].pack('L')).zero?
    values.unpack('L4') # user, system, idle, nice
  ensure
    task = Fiddle::Pointer.new(Fiddle::Handle::DEFAULT['mach_task_self_'])[0,4].unpack1('L')
    mach_port_deallocate(task, host) if host && !host.zero?
  end
end
