// Minimal nRF52840 SAADC for Zephyr's single-channel battery divider.
// One sample per trigger, synthetic mid-scale input, no analog timing or PPI.
using System;
using Antmicro.Renode.Core;
using Antmicro.Renode.Peripherals.Bus;

namespace Antmicro.Renode.Peripherals.Analog
{
    public class DyaBatterySaadc : IDoubleWordPeripheral, IKnownSize
    {
        public DyaBatterySaadc(IMachine machine)
        {
            this.machine = machine;
            IRQ = new GPIO();
        }

        public void Reset()
        {
            Array.Clear(registers, 0, registers.Length);
            started = false;
            IRQ.Unset();
        }

        public uint ReadDoubleWord(long offset)
        {
            return registers[offset / 4];
        }

        public void WriteDoubleWord(long offset, uint value)
        {
            switch(offset)
            {
            case 0x000: // TASKS_START
                if(Enabled && value == 1)
                {
                    started = true;
                    registers[Amount] = 0;
                    registers[Started] = 1;
                }
                break;
            case 0x004: // TASKS_SAMPLE
                if(Enabled && started && value == 1)
                {
                    Sample();
                }
                break;
            case 0x008: // TASKS_STOP
                if(value == 1)
                {
                    started = false;
                    registers[Stopped] = 1;
                }
                break;
            case 0x00C: // TASKS_CALIBRATEOFFSET
                if(Enabled && value == 1)
                {
                    registers[Calibrated] = 1;
                }
                break;
            case 0x300: // INTEN
            case 0x304: // INTENSET
            case 0x308: // INTENCLR
                var mask = registers[Inten];
                mask = offset == 0x304 ? mask | value : offset == 0x308 ? mask & ~value : value;
                registers[Inten] = registers[Inten + 1] = registers[Inten + 2] = mask;
                break;
            default:
                registers[offset / 4] = value;
                break;
            }

            uint events = 0;
            for(var i = 0; i <= Stopped - Started; i++)
            {
                events |= (registers[Started + i] & 1u) << i;
            }
            IRQ.Set((events & registers[Inten]) != 0);
        }

        private void Sample()
        {
            var count = registers[Amount];
            var ptr = registers[0x62C / 4];
            var limit = registers[0x630 / 4] & 0x7FFF;
            // EasyDMA transfers 16-bit samples to SRAM only.
            if(count >= limit || ptr < 0x20000000 || ptr > 0x2003FFFE - 2 * count)
            {
                return;
            }
            var resolution = (int)(registers[0x5F0 / 4] & 3);
            var sample = (ushort)(1 << (7 + 2 * resolution));
            machine.GetSystemBus(this).WriteWord(ptr + 2 * count, sample);
            registers[Amount] = count + 1;
            registers[0x108 / 4] = registers[0x10C / 4] = 1; // DONE, RESULTDONE
            if(count + 1 == limit)
            {
                registers[End] = 1;
                started = false;
            }
        }

        public GPIO IRQ { get; private set; }
        public long Size => 0x1000;
        private bool Enabled => registers[0x500 / 4] == 1;
        private bool started;
        private readonly IMachine machine;
        private readonly uint[] registers = new uint[0x1000 / 4];
        private const int Started = 0x100 / 4, End = 0x104 / 4, Calibrated = 0x110 / 4;
        private const int Stopped = 0x114 / 4, Inten = 0x300 / 4, Amount = 0x634 / 4;
    }
}
