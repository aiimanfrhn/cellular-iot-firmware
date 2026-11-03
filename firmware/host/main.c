/*
 * main.c - the firmware core running on a PC, driven over stdin/stdout.
 *
 * This is the "device" that tools/modem_sim.py talks to. It wires the
 * portable modules together exactly as an MCU main loop would:
 *
 *   UART RX bytes --> ring buffer --> modem_rx()   (ISR side / main side)
 *   modem_poll() every millisecond --> AT commands out through the HAL
 *   in READY, a telemetry frame every --telemetry-ms --> modem_send_data()
 *
 * The only differences are at the edges: "UART RX" bytes arrive as hex on
 * stdin, UART TX and events are printed on stdout, and time is a virtual
 * millisecond clock that only moves when told to. That makes every run
 * deterministic and lets a 2-minute scenario finish in well under a second.
 *
 * stdin, one command per line:
 *   rx <hex bytes>   bytes arriving from the modem since the last loop pass
 *   tick <ms>        advance the clock, polling once per millisecond
 *   stats            print the counters
 *   quit             print the counters and exit (EOF does the same)
 *
 * stdout, one event per line; every command is answered with "sync <ms>":
 *   config k=v ...                  printed once at start
 *   tx <ms> <text>                  a command written to the modem (no CR)
 *   power <ms> on|off               modem power control
 *   state <ms> <FROM> <TO> <reason> a state change
 *   telemetry <ms> queued|sent|failed seq=<n> [len=<n>]
 *   stats k=v ...
 *   error <message>                 a bad stdin command
 *
 * Options: --telemetry-ms N (0 = off, default 0), --max-recoveries N
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "modem.h"
#include "ringbuf.h"
#include "telemetry.h"

#define RX_BUFFER_SIZE 256u /* power of two */
#define TX_LINE_MAX    256u
#define STDIN_LINE_MAX 8192u

typedef struct host {
    uint32_t now;
    modem_t modem;
    ringbuf_t rx;
    uint8_t rx_storage[RX_BUFFER_SIZE];
    char tx_line[TX_LINE_MAX];
    size_t tx_len;
    uint32_t telemetry_ms;
    uint32_t telemetry_last;
    uint16_t seq;
    uint16_t seq_in_flight;
    bool in_flight;
    uint32_t sent_seen;
    uint32_t failed_seen;
} host_t;

/* ---- HAL implementation for the host ----------------------------------- */

static void flush_tx_line(host_t *h)
{
    size_t i;

    printf("tx %lu ", (unsigned long)h->now);
    for (i = 0u; i < h->tx_len; i++) {
        unsigned char c = (unsigned char)h->tx_line[i];
        if (c >= 0x20u && c <= 0x7Eu && c != '\\') {
            putchar(c);
        } else {
            printf("\\x%02X", c);
        }
    }
    putchar('\n');
    h->tx_len = 0u;
}

static void host_uart_write(void *ctx, const uint8_t *data, size_t len)
{
    host_t *h = ctx;
    size_t i;

    for (i = 0u; i < len; i++) {
        if (data[i] == '\r') {
            flush_tx_line(h);
        } else if (h->tx_len < TX_LINE_MAX) {
            h->tx_line[h->tx_len++] = (char)data[i];
        }
    }
}

static void host_set_power(void *ctx, bool on)
{
    host_t *h = ctx;
    printf("power %lu %s\n", (unsigned long)h->now, on ? "on" : "off");
}

static void host_on_state(void *ctx, modem_state_t from, modem_state_t to, modem_reason_t why,
                          uint32_t now_ms)
{
    (void)ctx;
    printf("state %lu %s %s %s\n", (unsigned long)now_ms, modem_state_name(from),
           modem_state_name(to), modem_reason_name(why));
}

/* ---- the "application" ------------------------------------------------- */

/* A stand-in sensor: deterministic values so tests can check the frames. */
static void read_fake_sensor(const host_t *h, telemetry_sample_t *s)
{
    s->seq = h->seq;
    s->uptime_s = h->now / 1000u;
    s->temp_centi_c = (int16_t)(2150 + (int)(h->seq % 20u) * 5);
    s->humidity_centi_pct = (uint16_t)(5500u + (h->seq % 10u) * 10u);
    s->supply_mv = 3600u;
    s->flags = modem_is_roaming(&h->modem) ? TELEMETRY_FLAG_ROAMING : 0u;
}

static void telemetry_step(host_t *h)
{
    const modem_stats_t *st = modem_stats(&h->modem);

    if (h->in_flight && (st->data_sent != h->sent_seen || st->data_failed != h->failed_seen)) {
        printf("telemetry %lu %s seq=%u\n", (unsigned long)h->now,
               st->data_sent != h->sent_seen ? "sent" : "failed", (unsigned)h->seq_in_flight);
        h->in_flight = false;
    }
    h->sent_seen = st->data_sent;
    h->failed_seen = st->data_failed;

    if (h->telemetry_ms == 0u || h->in_flight || modem_state(&h->modem) != MODEM_READY) {
        return;
    }
    if ((uint32_t)(h->now - h->telemetry_last) >= h->telemetry_ms) {
        telemetry_sample_t s;
        uint8_t frame[TELEMETRY_FRAME_LEN];
        size_t len;

        read_fake_sensor(h, &s);
        len = telemetry_encode(&s, frame, sizeof frame);
        if (modem_send_data(&h->modem, frame, len)) {
            printf("telemetry %lu queued seq=%u len=%u\n", (unsigned long)h->now,
                   (unsigned)s.seq, (unsigned)len);
            h->seq_in_flight = h->seq;
            h->seq++;
            h->in_flight = true;
            h->telemetry_last = h->now;
        }
    }
}

/* One pass of the main loop at the current time. */
static void main_loop_pass(host_t *h)
{
    uint8_t chunk[64];
    size_t n;

    while ((n = ringbuf_read(&h->rx, chunk, sizeof chunk)) > 0u) {
        modem_rx(&h->modem, chunk, n, h->now);
    }
    modem_poll(&h->modem, h->now);
    telemetry_step(h);
}

static void print_stats(const host_t *h)
{
    const modem_stats_t *s = modem_stats(&h->modem);

    printf("stats state=%s lines=%lu ignored=%lu overlong=%lu invalid=%lu urcs=%lu "
           "timeouts=%lu errors=%lu retries=%lu recoveries=%lu data_sent=%lu "
           "data_failed=%lu last_cme=%ld rx_overflows=%lu\n",
           modem_state_name(modem_state(&h->modem)), (unsigned long)s->lines,
           (unsigned long)s->ignored, (unsigned long)s->overlong, (unsigned long)s->invalid,
           (unsigned long)s->urcs, (unsigned long)s->timeouts, (unsigned long)s->errors,
           (unsigned long)s->retries, (unsigned long)s->recoveries, (unsigned long)s->data_sent,
           (unsigned long)s->data_failed, (long)s->last_cme,
           (unsigned long)ringbuf_overflows(&h->rx));
}

static void print_config(const host_t *h, const modem_config_t *c)
{

    printf("config boot_ms=%lu cmd_timeout_ms=%lu cmd_attempts=%u retry_delay_ms=%lu "
           "reg_poll_ms=%lu reg_timeout_ms=%lu health_poll_ms=%lu backoff_base_ms=%lu "
           "backoff_max_ms=%lu max_recoveries=%u telemetry_ms=%lu rx_buffer=%u\n",
           (unsigned long)c->boot_ms, (unsigned long)c->cmd_timeout_ms, (unsigned)c->cmd_attempts,
           (unsigned long)c->retry_delay_ms, (unsigned long)c->reg_poll_ms,
           (unsigned long)c->reg_timeout_ms, (unsigned long)c->health_poll_ms,
           (unsigned long)c->backoff_base_ms, (unsigned long)c->backoff_max_ms,
           (unsigned)c->max_recoveries, (unsigned long)h->telemetry_ms, RX_BUFFER_SIZE);
}

/* ---- stdin command handling -------------------------------------------- */

static int hex_value(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

/* "rx" plays the UART interrupt: every byte goes through the ring buffer. */
static void command_rx(host_t *h, const char *hex)
{
    while (hex[0] != '\0' && hex[1] != '\0') {
        int hi = hex_value(hex[0]);
        int lo = hex_value(hex[1]);
        if (hi < 0 || lo < 0) {
            printf("error bad hex\n");
            break;
        }
        (void)ringbuf_put(&h->rx, (uint8_t)(hi * 16 + lo)); /* overflow is counted */
        hex += 2;
    }
    main_loop_pass(h);
}

static void command_tick(host_t *h, const char *arg)
{
    unsigned long ms = strtoul(arg, NULL, 10);

    while (ms-- > 0ul) {
        h->now++;
        main_loop_pass(h);
    }
}

static bool parse_args(int argc, char **argv, host_t *h, modem_config_t *cfg)
{
    int i;

    for (i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--telemetry-ms") == 0 && i + 1 < argc) {
            h->telemetry_ms = (uint32_t)strtoul(argv[++i], NULL, 10);
        } else if (strcmp(argv[i], "--max-recoveries") == 0 && i + 1 < argc) {
            cfg->max_recoveries = (uint8_t)strtoul(argv[++i], NULL, 10);
        } else {
            fprintf(stderr, "usage: %s [--telemetry-ms N] [--max-recoveries N]\n", argv[0]);
            return false;
        }
    }
    return true;
}

int main(int argc, char **argv)
{
    static host_t host; /* large-ish: keep it off the stack */
    static char line[STDIN_LINE_MAX];
    host_t *h = &host;
    modem_config_t cfg;
    modem_hal_t hal;

    modem_default_config(&cfg);
    if (!parse_args(argc, argv, h, &cfg)) {
        return 2;
    }
    (void)ringbuf_init(&h->rx, h->rx_storage, RX_BUFFER_SIZE);
    hal.ctx = h;
    hal.write = host_uart_write;
    hal.set_power = host_set_power;

    print_config(h, &cfg);
    modem_init(&h->modem, &cfg, &hal, host_on_state, h, h->now);
    printf("sync %lu\n", (unsigned long)h->now);
    fflush(stdout);

    while (fgets(line, sizeof line, stdin) != NULL) {
        line[strcspn(line, "\r\n")] = '\0';
        if (strncmp(line, "rx ", 3) == 0) {
            command_rx(h, line + 3);
        } else if (strncmp(line, "tick ", 5) == 0) {
            command_tick(h, line + 5);
        } else if (strcmp(line, "stats") == 0) {
            print_stats(h);
        } else if (strcmp(line, "quit") == 0) {
            break;
        } else if (line[0] != '\0') {
            printf("error unknown command\n");
        }
        printf("sync %lu\n", (unsigned long)h->now);
        fflush(stdout);
    }
    print_stats(h);
    fflush(stdout);
    return 0;
}
