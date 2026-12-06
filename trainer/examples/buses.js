/* Worked examples for the hardware and buses study guide; see examples.js for the format. */
export default [
  {
    id: 'buses-gpio-debounce',
    title: 'Debouncing a button with a pull-up',
    explain: `With a pull-up and a button to ground, released reads <b>1</b> and pressed reads <b>0</b> (active low); without the pull-up the input would float. The raw samples show four falling edges for a single press because the contacts bounce. The debouncer only accepts a new level after it has been stable for 4 ms, so it reports exactly one press and one release.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

/* Raw pin, sampled once per ms. Pull-up: 1 = released, 0 = pressed.
   The contacts bounce for a few ms on press and on release. */
static const uint8_t raw[] = { 1, 1, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0,
                               0, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1 };
#define STABLE_MS 4u   /* a new level must hold this long to count */

int main(void) {
    uint8_t stable = 1, last = 1;
    unsigned count = 0, raw_edges = 0, presses = 0;

    for (unsigned ms = 0; ms < sizeof raw; ms++) {
        uint8_t s = raw[ms];
        if (ms > 0 && raw[ms - 1] == 1 && s == 0) raw_edges++;  /* naive count */

        if (s == last) {
            if (count < STABLE_MS) count++;
        } else {
            last = s;                  /* level changed: restart the timer */
            count = 1;
        }
        if (count == STABLE_MS && s != stable) {
            stable = s;
            printf("%2u ms: %s\n", ms, stable ? "released" : "pressed");
            if (!stable) presses++;
        }
    }
    printf("falling edges on the raw pin: %u\n", raw_edges);
    printf("debounced presses: %u\n", presses);
    return 0;
}
`,
    prints: '10 ms: pressed\n19 ms: released\nfalling edges on the raw pin: 4\ndebounced presses: 1\n',
  },
  {
    id: 'buses-uart-baud',
    title: 'UART 8N1 framing and baud divisor maths',
    explain: `8N1 puts a start bit, 8 data bits (<b>LSB first</b>) and a stop bit on the wire, so a byte costs 10 bits and 115200 baud carries 11,520 bytes per second. The divisor is the peripheral clock over 16 &times; baud; rounding it to an integer here leaves a 3.5% error, which is why real UARTs have fractional divisors. If the clock is not what the code assumed (8 MHz instead of 16 MHz), the baud rate is half and you see garbage and framing errors.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <inttypes.h>

/* start bit (0), d0..d7 LSB first, stop bit (1) */
static void frame_8n1(uint8_t byte, char out[13]) {
    int n = 0;
    out[n++] = '0';
    out[n++] = '|';
    for (int i = 0; i < 8; i++) out[n++] = ((byte >> i) & 1u) ? '1' : '0';
    out[n++] = '|';
    out[n++] = '1';
    out[n] = '\0';
}

/* Error in tenths of a percent, printed with its sign. */
static void print_error(uint32_t actual, uint32_t wanted) {
    long long tenths = ((long long)actual - wanted) * 1000 / wanted;
    if (tenths < 0) { putchar('-'); tenths = -tenths; }
    printf("%lld.%lld%%\n", tenths / 10, tenths % 10);
}

int main(void) {
    char bits[13];
    frame_8n1('A', bits);
    printf("'A' = 0x41 on the wire: %s\n", bits);

    const uint32_t baud = 115200;
    printf("%" PRIu32 " baud / 10 bits = %" PRIu32 " bytes/s\n", baud, baud / 10);

    const uint32_t clk = 16000000;                       /* assumed clock */
    uint32_t div = (clk + 8 * baud) / (16 * baud);       /* rounded */
    uint32_t actual = clk / (16 * div);
    printf("16 MHz: divisor %" PRIu32 ", actual %" PRIu32 " baud, error ", div, actual);
    print_error(actual, baud);

    actual = 8000000 / (16 * div);                       /* the clock was 8 MHz */
    printf(" 8 MHz, same divisor: actual %" PRIu32 " baud, error ", actual);
    print_error(actual, baud);
    return 0;
}
`,
    prints: "'A' = 0x41 on the wire: 0|10000010|1\n115200 baud / 10 bits = 11520 bytes/s\n16 MHz: divisor 9, actual 111111 baud, error -3.5%\n 8 MHz, same divisor: actual 55555 baud, error -51.7%\n",
  },
  {
    id: 'buses-i2c-address',
    title: 'I²C address byte: the 7-bit versus 8-bit trap',
    explain: `The first byte on the wire is the <b>7-bit address shifted left</b> plus the R/W bit, so 0x48 becomes 0x90 for a write and 0x91 for a read. Each byte is followed by a ninth clock where the receiver pulls SDA low to ACK. Passing the datasheet's 0x90 as if it were the 7-bit address sends 0x20, nobody answers, and you get a NACK: the most common I²C bring-up bug after missing pull-ups.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

#define DEVICE_ADDR 0x48u     /* the one device on our simulated bus (7-bit) */

static char wire[40];          /* S = start, A = ACK, N = NACK, P = stop */
static int pos;
static void put(char c) { wire[pos++] = c; }

/* 8 data bits MSB first, then the 9th bit driven by the receiver. */
static void send_byte(uint8_t b, int acked) {
    for (int i = 7; i >= 0; i--) put(((b >> i) & 1u) ? '1' : '0');
    put(acked ? 'A' : 'N');
    put(' ');
}

static void write_register(unsigned addr7, uint8_t reg) {
    pos = 0;
    put('S'); put(' ');
    uint8_t first = (uint8_t)((addr7 << 1) | 0u);   /* R/W = 0: write */
    int ack = (addr7 == DEVICE_ADDR);                /* only a match pulls SDA low */
    send_byte(first, ack);
    if (ack) send_byte(reg, 1);                      /* register pointer */
    put('P'); put('\0');
    printf("addr 0x%02X: first byte 0x%02X  %s\n", addr7, first, wire);
}

int main(void) {
    write_register(0x48, 0x01);   /* correct 7-bit address */
    write_register(0x90, 0x01);   /* datasheet's 8-bit form used by mistake */
    printf("read from 0x48: first byte 0x%02X\n", (DEVICE_ADDR << 1) | 1u);
    return 0;
}
`,
    prints: 'addr 0x48: first byte 0x90  S 10010000A 00000001A P\naddr 0x90: first byte 0x20  S 00100000N P\nread from 0x48: first byte 0x91\n',
  },
  {
    id: 'buses-spi-adc-endian',
    title: 'SPI full duplex, a big-endian ADC result and millivolts',
    explain: `Every SPI clock shifts one bit out on MOSI <b>and</b> one bit in on MISO, so to read two bytes the master must send two dummy bytes, and the byte received during the command is junk. The ADC sends its 12-bit result big-endian; building it from bytes with shifts gives 2048, while <code>memcpy</code> into a <code>uint16_t</code> on a little-endian CPU swaps the bytes. The conversion <code>counts * 3300 / 4096</code> stays in integer millivolts.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <inttypes.h>

#define ADC_READ 0x80u
static const uint16_t adc_counts = 2048;   /* pin at half the 3.3 V reference */
static uint8_t slave_tx[3] = { 0xFF, 0xFF, 0xFF };
static unsigned slave_idx;                  /* reset when CS goes low */

/* One byte, MSB first: each of the 8 clocks moves a bit both ways at once. */
static uint8_t spi_transfer(uint8_t mosi) {
    uint8_t out = slave_tx[slave_idx], rx = 0, slave_rx = 0;
    for (int i = 7; i >= 0; i--) {
        rx = (uint8_t)((rx << 1) | ((out >> i) & 1u));            /* MISO */
        slave_rx = (uint8_t)((slave_rx << 1) | ((mosi >> i) & 1u)); /* MOSI */
    }
    if (slave_idx == 0 && slave_rx == ADC_READ) {   /* result goes out next */
        slave_tx[1] = (uint8_t)(adc_counts >> 8);    /* big-endian: high first */
        slave_tx[2] = (uint8_t)(adc_counts & 0xFFu);
    }
    slave_idx++;
    return rx;
}

int main(void) {
    uint8_t rx[3];
    slave_idx = 0;                          /* CS low */
    rx[0] = spi_transfer(ADC_READ);
    rx[1] = spi_transfer(0x00);             /* dummy bytes clock the data in */
    rx[2] = spi_transfer(0x00);
    /* CS high */
    printf("MISO bytes: %02X %02X %02X\n", rx[0], rx[1], rx[2]);

    uint16_t counts = (uint16_t)(((rx[1] << 8) | rx[2]) & 0x0FFF);
    uint16_t wrong;
    memcpy(&wrong, &rx[1], sizeof wrong);   /* host order: little-endian */
    uint32_t mv = (uint32_t)counts * 3300u / 4096u;
    printf("from bytes: %u counts = %" PRIu32 " mV\n", counts, mv);
    printf("memcpy:     %u counts (bytes swapped)\n", wrong);
    return 0;
}
`,
    prints: 'MISO bytes: FF 08 00\nfrom bytes: 2048 counts = 1650 mV\nmemcpy:     8 counts (bytes swapped)\n',
  },
];
