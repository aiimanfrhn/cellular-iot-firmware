/*
 * modem.h - cellular modem connection manager.
 *
 * Brings a modem from power-on to "registered on the network", keeps it
 * there, and recovers when it falls off. It uses only public commands from
 * ITU-T V.250 and 3GPP TS 27.007:
 *
 *   AT            probe: is the modem alive and answering?
 *   ATE0          turn command echo off
 *   AT+CMEE=1     report errors as "+CME ERROR: <n>" instead of "ERROR"
 *   AT+CEREG=1    report registration changes as +CEREG: <stat> URCs
 *   AT+CPIN?      is the SIM present and unlocked?
 *   AT+CEREG?     poll the EPS (LTE / LTE-M / NB-IoT) registration status
 *   AT+CSODCP     send a small payload (NB-IoT control-plane data)
 *
 * States (see firmware/README.md for the full transition table):
 *
 *   POWER_UP -> PROBING -> CONFIGURING -> SIM_CHECK -> REGISTERING -> READY
 *       ^                                                  ^           |
 *       |                                                  +-- URC ----+
 *    BACKOFF <---- any unrecoverable step failure, with exponential delay
 *       |
 *       +--> FAILED once max_recoveries consecutive recoveries have failed
 *
 * Usage: call modem_rx() with bytes from the UART receive buffer and
 * modem_poll() regularly (every few ms) with the current time. Neither
 * blocks. All memory is inside modem_t; nothing is allocated.
 *
 * Rules that keep the logic simple and testable:
 *  - at most one command is in flight; commands are sent only from
 *    modem_poll() when the channel is idle;
 *  - every command has a timeout and a bounded number of attempts;
 *  - a response that arrives after the state has changed is discarded.
 */
#ifndef MODEM_H
#define MODEM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "at.h"
#include "hal.h"

#define MODEM_DATA_MAX 64u                               /* payload bytes */
#define MODEM_CMD_MAX  (24u + 2u * MODEM_DATA_MAX + 1u)  /* AT+CSODCP=... */

typedef enum {
    MODEM_POWER_UP,    /* modem switched on, waiting for it to boot */
    MODEM_PROBING,     /* AT until OK */
    MODEM_CONFIGURING, /* ATE0, AT+CMEE=1, AT+CEREG=1 */
    MODEM_SIM_CHECK,   /* AT+CPIN? until READY */
    MODEM_REGISTERING, /* poll AT+CEREG? until registered */
    MODEM_READY,       /* registered; health checks; data can be sent */
    MODEM_BACKOFF,     /* modem off, waiting before a full restart */
    MODEM_FAILED,      /* gave up; needs a watchdog reset or operator */
    MODEM_STATE_COUNT
} modem_state_t;

typedef enum {
    MODEM_REASON_NONE,
    MODEM_REASON_START,         /* first power-up */
    MODEM_REASON_NO_RESPONSE,   /* a command timed out on every attempt */
    MODEM_REASON_COMMAND_ERROR, /* a command returned ERROR on every attempt */
    MODEM_REASON_SIM_ERROR,     /* +CME ERROR on AT+CPIN?, e.g. no SIM (10) */
    MODEM_REASON_SIM_LOCKED,    /* SIM wants a PIN/PUK: not retried */
    MODEM_REASON_REG_DENIED,    /* +CEREG stat 3 */
    MODEM_REASON_REG_TIMEOUT,   /* not registered within reg_timeout_ms */
    MODEM_REASON_LINK_LOST,     /* de-registration seen while READY */
    MODEM_REASON_COUNT
} modem_reason_t;

typedef struct modem_config {
    uint32_t boot_ms;         /* power-on to first probe */
    uint32_t cmd_timeout_ms;  /* per attempt */
    uint8_t cmd_attempts;     /* attempts per command, >= 1 */
    uint32_t retry_delay_ms;  /* between attempts */
    uint32_t reg_poll_ms;     /* AT+CEREG? interval while registering */
    uint32_t reg_timeout_ms;  /* give up registering after this long */
    uint32_t health_poll_ms;  /* AT+CEREG? interval while READY */
    uint32_t backoff_base_ms; /* first recovery delay; doubles each time */
    uint32_t backoff_max_ms;  /* cap on the recovery delay */
    uint8_t max_recoveries;   /* consecutive recoveries before FAILED; 0 = never */
    uint8_t pdp_cid;          /* context id used by AT+CSODCP */
} modem_config_t;

typedef struct modem_stats {
    uint32_t lines;       /* complete lines received */
    uint32_t ignored;     /* lines that matched nothing (noise, stale OK) */
    uint32_t overlong;    /* lines dropped for exceeding AT_LINE_MAX */
    uint32_t invalid;     /* lines dropped for bad bytes */
    uint32_t urcs;        /* unsolicited result codes */
    uint32_t timeouts;    /* command attempts that timed out */
    uint32_t errors;      /* ERROR / +CME ERROR results */
    uint32_t retries;     /* command re-sends */
    uint32_t recoveries;  /* entries into BACKOFF, ever */
    uint32_t data_sent;   /* payloads acknowledged with OK */
    uint32_t data_failed; /* payloads that got ERROR, timed out or were cut off */
    int32_t last_cme;     /* most recent +CME ERROR code, -1 if none/text */
} modem_stats_t;

typedef void (*modem_state_cb)(void *ctx, modem_state_t from, modem_state_t to,
                               modem_reason_t why, uint32_t now_ms);

typedef struct modem {
    modem_config_t cfg;
    modem_hal_t hal;
    modem_state_cb on_state;
    void *on_state_ctx;

    at_line_t rx;
    modem_state_t state;
    modem_reason_t reason; /* why we entered the current state */
    uint32_t state_since;

    bool timer_armed; /* one timer per state: boot, retry, poll, backoff */
    uint32_t timer_start;
    uint32_t timer_len;

    struct {
        bool active;         /* sent, waiting for a final result code */
        bool retry;          /* the timer will re-send this command */
        bool is_data;        /* AT+CSODCP: never retried (see README) */
        modem_state_t owner; /* state that sent it */
        const char *prefix;  /* information response prefix, or NULL */
        uint32_t sent_at;
        uint8_t attempts;
        uint8_t max_attempts;
        bool got_info;
        size_t len;
        char text[MODEM_CMD_MAX + 1];
        char info[AT_LINE_MAX + 1];
    } cmd;

    uint8_t config_step;
    uint32_t reg_started;
    int32_t reg_stat;
    bool roaming;
    uint8_t consecutive_recoveries;
    uint32_t backoff_ms; /* delay chosen for the current/last BACKOFF */

    bool data_pending;
    size_t data_len;
    uint8_t data[MODEM_DATA_MAX];

    modem_stats_t stats;
} modem_t;

/* Sensible defaults for a real modem (seconds, not milliseconds). */
void modem_default_config(modem_config_t *cfg);

/* Start the state machine: powers the modem on and enters POWER_UP. The
 * callback (may be NULL) is called on every state change, and once from
 * here with from == to == MODEM_POWER_UP. cfg values of 0 for
 * cmd_attempts are treated as 1. */
void modem_init(modem_t *m, const modem_config_t *cfg, const modem_hal_t *hal,
                modem_state_cb on_state, void *cb_ctx, uint32_t now_ms);

/* Feed received bytes (any chunking: one byte, half a line, many lines). */
void modem_rx(modem_t *m, const uint8_t *data, size_t len, uint32_t now_ms);

/* Run timers and send the next command if one is due. */
void modem_poll(modem_t *m, uint32_t now_ms);

/* Queue one payload for sending. Returns false if the modem is not READY,
 * a payload is already queued, or len is 0 or above MODEM_DATA_MAX. The
 * result arrives later in stats.data_sent / stats.data_failed. */
bool modem_send_data(modem_t *m, const uint8_t *data, size_t len);

modem_state_t modem_state(const modem_t *m);
modem_reason_t modem_reason(const modem_t *m);
const modem_stats_t *modem_stats(const modem_t *m);
bool modem_is_roaming(const modem_t *m);
bool modem_data_busy(const modem_t *m);
uint32_t modem_backoff_ms(const modem_t *m);

const char *modem_state_name(modem_state_t s);
const char *modem_reason_name(modem_reason_t r);

/* The delay before the n-th consecutive recovery (n >= 1):
 * min(base * 2^(n-1), max), computed without overflow. Exposed for tests. */
uint32_t modem_backoff_for(const modem_config_t *cfg, uint32_t n);

#endif /* MODEM_H */
