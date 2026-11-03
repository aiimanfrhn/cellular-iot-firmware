/* modem.c - modem connection state machine. See modem.h and firmware/README.md. */
#include "modem.h"

#include <string.h>

static const char *const config_commands[] = {
    "ATE0",       /* echo off: fewer lines to parse */
    "AT+CMEE=1",  /* numeric +CME ERROR codes */
    "AT+CEREG=1", /* registration URCs: "+CEREG: <stat>" */
};
#define CONFIG_STEPS ((uint8_t)(sizeof config_commands / sizeof config_commands[0]))

typedef enum { FAIL_TIMEOUT, FAIL_ERROR } fail_t;

/* ---- small helpers ----------------------------------------------------- */

static bool elapsed(uint32_t now, uint32_t start, uint32_t len)
{
    return (uint32_t)(now - start) >= len; /* wrap-safe */
}

static void arm_timer(modem_t *m, uint32_t now, uint32_t len)
{
    m->timer_armed = true;
    m->timer_start = now;
    m->timer_len = len;
}

static void set_power(modem_t *m, bool on)
{
    if (m->hal.set_power != NULL) {
        m->hal.set_power(m->hal.ctx, on);
    }
}

/* Bounded string building without printf (keeps an MCU image small). */
static void cmd_append(modem_t *m, const char *s)
{
    while (*s != '\0' && m->cmd.len < MODEM_CMD_MAX) {
        m->cmd.text[m->cmd.len++] = *s++;
    }
    m->cmd.text[m->cmd.len] = '\0';
}

static void cmd_append_uint(modem_t *m, uint32_t v)
{
    char digits[11];
    size_t n = 0u;

    do {
        digits[n++] = (char)('0' + (v % 10u));
        v /= 10u;
    } while (v != 0u);
    while (n > 0u && m->cmd.len < MODEM_CMD_MAX) {
        m->cmd.text[m->cmd.len++] = digits[--n];
    }
    m->cmd.text[m->cmd.len] = '\0';
}

static void cmd_append_hex(modem_t *m, const uint8_t *data, size_t len)
{
    static const char hex[] = "0123456789ABCDEF";
    size_t i;

    for (i = 0u; i < len && m->cmd.len + 2u <= MODEM_CMD_MAX; i++) {
        m->cmd.text[m->cmd.len++] = hex[data[i] >> 4];
        m->cmd.text[m->cmd.len++] = hex[data[i] & 0x0Fu];
    }
    m->cmd.text[m->cmd.len] = '\0';
}

/* ---- commands ---------------------------------------------------------- */

static void cmd_transmit(modem_t *m, uint32_t now)
{
    static const uint8_t cr = '\r';

    m->cmd.active = true;
    m->cmd.retry = false;
    m->cmd.got_info = false;
    m->cmd.info[0] = '\0';
    m->cmd.sent_at = now;
    m->cmd.attempts++;
    m->hal.write(m->hal.ctx, (const uint8_t *)m->cmd.text, m->cmd.len);
    m->hal.write(m->hal.ctx, &cr, 1u); /* V.250: a command line ends with CR */
}

/* Start a new command (attempt 1). The text is built by the caller with
 * cmd_append* after this, before cmd_transmit. */
static void cmd_begin(modem_t *m, const char *text, const char *prefix, uint8_t max_attempts)
{
    m->cmd.len = 0u;
    m->cmd.text[0] = '\0';
    m->cmd.prefix = prefix;
    m->cmd.owner = m->state;
    m->cmd.attempts = 0u;
    m->cmd.max_attempts = max_attempts;
    m->cmd.is_data = false;
    cmd_append(m, text);
}

static void send_simple(modem_t *m, uint32_t now, const char *text, const char *prefix)
{
    cmd_begin(m, text, prefix, m->cfg.cmd_attempts);
    cmd_transmit(m, now);
}

static void send_data(modem_t *m, uint32_t now)
{
    /* AT+CSODCP=<cid>,<cpdata_length>,"<cpdata as hex>" (TS 27.007 10.1.43).
     * One attempt only: if the OK is lost we cannot know whether the
     * network got the data, and re-sending could duplicate it. The frame's
     * sequence number lets the server spot gaps instead. */
    cmd_begin(m, "AT+CSODCP=", NULL, 1u);
    m->cmd.is_data = true;
    cmd_append_uint(m, m->cfg.pdp_cid);
    cmd_append(m, ",");
    cmd_append_uint(m, (uint32_t)m->data_len);
    cmd_append(m, ",\"");
    cmd_append_hex(m, m->data, m->data_len);
    cmd_append(m, "\"");
    cmd_transmit(m, now);
}

/* ---- state changes ----------------------------------------------------- */

static void enter(modem_t *m, modem_state_t next, modem_reason_t why, uint32_t now)
{
    modem_state_t prev = m->state;

    m->state = next;
    m->reason = why;
    m->state_since = now;
    m->timer_armed = false;
    m->cmd.retry = false;
    if (next != MODEM_READY) {
        m->data_pending = false;
    }

    switch (next) {
    case MODEM_POWER_UP:
        set_power(m, true);
        arm_timer(m, now, m->cfg.boot_ms);
        break;
    case MODEM_CONFIGURING:
        m->config_step = 0u;
        arm_timer(m, now, 0u);
        break;
    case MODEM_REGISTERING:
        m->reg_started = now;
        arm_timer(m, now, 0u);
        break;
    case MODEM_PROBING:
    case MODEM_SIM_CHECK:
        arm_timer(m, now, 0u); /* send on the next poll */
        break;
    case MODEM_READY:
        m->consecutive_recoveries = 0u; /* backoff starts again from base */
        arm_timer(m, now, m->cfg.health_poll_ms);
        break;
    case MODEM_BACKOFF:
        set_power(m, false);
        at_line_init(&m->rx); /* a half-received line is junk now */
        arm_timer(m, now, m->backoff_ms);
        break;
    case MODEM_FAILED:
        set_power(m, false); /* save the battery until someone intervenes */
        at_line_init(&m->rx);
        break;
    case MODEM_STATE_COUNT:
        break;
    }

    if (m->on_state != NULL) {
        m->on_state(m->on_state_ctx, prev, next, why, now);
    }
}

uint32_t modem_backoff_for(const modem_config_t *cfg, uint32_t n)
{
    uint32_t delay = cfg->backoff_base_ms;
    uint32_t i;

    for (i = 1u; i < n && delay < cfg->backoff_max_ms; i++) {
        delay = (delay > cfg->backoff_max_ms / 2u) ? cfg->backoff_max_ms : delay * 2u;
    }
    return delay < cfg->backoff_max_ms ? delay : cfg->backoff_max_ms;
}

/* A step failed for good: power the modem off, wait, and start again from
 * POWER_UP - or give up once too many recoveries in a row have failed. */
static void recover(modem_t *m, modem_reason_t why, uint32_t now)
{
    if (m->cfg.max_recoveries != 0u && m->consecutive_recoveries >= m->cfg.max_recoveries) {
        enter(m, MODEM_FAILED, why, now);
        return;
    }
    m->consecutive_recoveries++;
    m->stats.recoveries++;
    m->backoff_ms = modem_backoff_for(&m->cfg, m->consecutive_recoveries);
    enter(m, MODEM_BACKOFF, why, now);
}

/* ---- results ----------------------------------------------------------- */

static void command_failed(modem_t *m, fail_t how, uint32_t now)
{
    if (m->cmd.is_data) {
        m->stats.data_failed++;
        m->data_pending = false;
        return; /* the health check decides whether the link is gone */
    }
    if (m->cmd.attempts < m->cmd.max_attempts) {
        m->stats.retries++;
        m->cmd.retry = true;
        arm_timer(m, now, m->cfg.retry_delay_ms);
        return;
    }
    if (how == FAIL_TIMEOUT) {
        recover(m, MODEM_REASON_NO_RESPONSE, now);
    } else if (m->state == MODEM_SIM_CHECK) {
        recover(m, MODEM_REASON_SIM_ERROR, now);
    } else {
        recover(m, MODEM_REASON_COMMAND_ERROR, now);
    }
}

static void registration_result(modem_t *m, int32_t stat, uint32_t now)
{
    m->reg_stat = stat;
    if (at_reg_is_registered(stat)) {
        m->roaming = (stat == AT_REG_ROAMING);
        if (m->state == MODEM_READY) {
            arm_timer(m, now, m->cfg.health_poll_ms);
        } else {
            enter(m, MODEM_READY, MODEM_REASON_NONE, now);
        }
    } else if (m->state == MODEM_READY) {
        enter(m, MODEM_REGISTERING, MODEM_REASON_LINK_LOST, now);
    } else if (stat == AT_REG_DENIED) {
        /* Often temporary (e.g. no suitable cells in this tracking area);
         * a power cycle after a backoff is the standard remedy. */
        recover(m, MODEM_REASON_REG_DENIED, now);
    } else if (elapsed(now, m->reg_started, m->cfg.reg_timeout_ms)) {
        recover(m, MODEM_REASON_REG_TIMEOUT, now);
    } else {
        arm_timer(m, now, m->cfg.reg_poll_ms); /* still searching */
    }
}

static void command_ok(modem_t *m, uint32_t now)
{
    int32_t stat = AT_REG_UNKNOWN;

    if (m->cmd.is_data) {
        m->stats.data_sent++;
        m->data_pending = false;
        return;
    }
    switch (m->state) {
    case MODEM_PROBING:
        enter(m, MODEM_CONFIGURING, MODEM_REASON_NONE, now);
        break;
    case MODEM_CONFIGURING:
        m->config_step++;
        if (m->config_step >= CONFIG_STEPS) {
            enter(m, MODEM_SIM_CHECK, MODEM_REASON_NONE, now);
        } else {
            arm_timer(m, now, 0u);
        }
        break;
    case MODEM_SIM_CHECK:
        if (!m->cmd.got_info) {
            command_failed(m, FAIL_ERROR, now); /* OK without +CPIN: line */
        } else if (strcmp(at_params(m->cmd.info), "READY") == 0) {
            enter(m, MODEM_REGISTERING, MODEM_REASON_NONE, now);
        } else {
            /* SIM PIN, SIM PUK, PH-SIM PIN...: the firmware holds no
             * credentials, and guessing would lock the SIM. Stop. */
            enter(m, MODEM_FAILED, MODEM_REASON_SIM_LOCKED, now);
        }
        break;
    case MODEM_REGISTERING:
    case MODEM_READY:
        if (m->cmd.got_info && at_parse_reg(m->cmd.info, true, &stat)) {
            registration_result(m, stat, now);
        } else {
            command_failed(m, FAIL_ERROR, now); /* missing or garbled +CEREG: */
        }
        break;
    case MODEM_POWER_UP:
    case MODEM_BACKOFF:
    case MODEM_FAILED:
    case MODEM_STATE_COUNT:
        break;
    }
}

static void finish_command(modem_t *m, at_kind_t kind, int cme, uint32_t now)
{
    m->cmd.active = false;
    if (kind != AT_KIND_OK) {
        m->stats.errors++;
        m->stats.last_cme = (kind == AT_KIND_CME_ERROR) ? (int32_t)cme : -1;
    }
    if (m->cmd.owner != m->state) {
        /* The state changed (e.g. a URC) while this was in flight. */
        if (m->cmd.is_data) {
            m->stats.data_failed++; /* outcome unknown: count as failed */
        }
        return;
    }
    if (kind == AT_KIND_OK) {
        command_ok(m, now);
    } else {
        command_failed(m, FAIL_ERROR, now);
    }
}

static void handle_urc(modem_t *m, const char *line, uint32_t now)
{
    int32_t stat = AT_REG_UNKNOWN;

    m->stats.urcs++;
    if (!at_parse_reg(line, false, &stat)) {
        return; /* a URC we do not act on (or a malformed one) */
    }
    m->reg_stat = stat;
    if (m->state == MODEM_READY && !at_reg_is_registered(stat)) {
        enter(m, MODEM_REGISTERING, MODEM_REASON_LINK_LOST, now);
    } else if (m->state == MODEM_REGISTERING && at_reg_is_registered(stat) && !m->cmd.active) {
        /* Registered between polls: no need to wait for the next one. If a
         * poll is in flight its own answer will carry the same news. */
        m->roaming = (stat == AT_REG_ROAMING);
        enter(m, MODEM_READY, MODEM_REASON_NONE, now);
    }
}

static void handle_line(modem_t *m, const char *line, uint32_t now)
{
    int cme = -1;
    at_kind_t kind = at_classify(line, &cme);
    int32_t stat = AT_REG_UNKNOWN;

    if (kind == AT_KIND_ECHO) {
        return; /* echo of our own command before ATE0 took effect */
    }
    if (m->cmd.active) {
        if (at_kind_is_final(kind)) {
            finish_command(m, kind, cme, now);
            return;
        }
        if (kind == AT_KIND_PREFIXED && m->cmd.prefix != NULL && at_has_prefix(line, m->cmd.prefix)) {
            /* "+CEREG: 2" during AT+CEREG? is a URC that happens to share
             * the prefix: the read response always has <n>,<stat>. */
            bool urc_lookalike = at_parse_reg(line, false, &stat) && !at_parse_reg(line, true, &stat);
            if (!urc_lookalike) {
                memcpy(m->cmd.info, line, strlen(line) + 1u);
                m->cmd.got_info = true;
                return;
            }
        }
    }
    if (kind == AT_KIND_PREFIXED) {
        handle_urc(m, line, now);
    } else {
        m->stats.ignored++; /* noise, a stray OK, an unexpected text line */
    }
}

/* ---- public API -------------------------------------------------------- */

void modem_default_config(modem_config_t *cfg)
{
    cfg->boot_ms = 3000u;
    cfg->cmd_timeout_ms = 1000u;
    cfg->cmd_attempts = 3u;
    cfg->retry_delay_ms = 500u;
    cfg->reg_poll_ms = 2000u;
    cfg->reg_timeout_ms = 120000u;
    cfg->health_poll_ms = 30000u;
    cfg->backoff_base_ms = 2000u;
    cfg->backoff_max_ms = 60000u;
    cfg->max_recoveries = 5u;
    cfg->pdp_cid = 1u;
}

void modem_init(modem_t *m, const modem_config_t *cfg, const modem_hal_t *hal,
                modem_state_cb on_state, void *cb_ctx, uint32_t now_ms)
{
    memset(m, 0, sizeof *m);
    m->cfg = *cfg;
    if (m->cfg.cmd_attempts == 0u) {
        m->cfg.cmd_attempts = 1u;
    }
    m->hal = *hal;
    m->on_state = on_state;
    m->on_state_ctx = cb_ctx;
    m->reg_stat = AT_REG_UNKNOWN;
    m->stats.last_cme = -1;
    at_line_init(&m->rx);
    m->state = MODEM_POWER_UP;
    enter(m, MODEM_POWER_UP, MODEM_REASON_START, now_ms);
}

void modem_rx(modem_t *m, const uint8_t *data, size_t len, uint32_t now_ms)
{
    size_t i;

    for (i = 0u; i < len; i++) {
        switch (at_line_feed(&m->rx, data[i])) {
        case AT_RX_LINE:
            m->stats.lines++;
            handle_line(m, at_line_text(&m->rx), now_ms);
            break;
        case AT_RX_OVERLONG:
            m->stats.overlong++;
            break;
        case AT_RX_INVALID:
            m->stats.invalid++;
            break;
        case AT_RX_NONE:
            break;
        }
    }
}

/* Act on an expired state timer. Returns true if that only changed state
 * (POWER_UP -> PROBING, BACKOFF -> POWER_UP), so the new state's own timer,
 * which may already be due, should be checked straight away. */
static bool run_timer(modem_t *m, uint32_t now)
{
    if (!m->timer_armed || !elapsed(now, m->timer_start, m->timer_len)) {
        return false;
    }
    m->timer_armed = false;
    if (m->cmd.retry) {
        cmd_transmit(m, now); /* same text, next attempt */
        return false;
    }
    switch (m->state) {
    case MODEM_POWER_UP:
        enter(m, MODEM_PROBING, MODEM_REASON_NONE, now);
        return true;
    case MODEM_PROBING:
        send_simple(m, now, "AT", NULL);
        break;
    case MODEM_CONFIGURING:
        send_simple(m, now, config_commands[m->config_step], NULL);
        break;
    case MODEM_SIM_CHECK:
        send_simple(m, now, "AT+CPIN?", "+CPIN:");
        break;
    case MODEM_REGISTERING:
    case MODEM_READY: /* health check */
        send_simple(m, now, "AT+CEREG?", "+CEREG:");
        break;
    case MODEM_BACKOFF:
        enter(m, MODEM_POWER_UP, MODEM_REASON_NONE, now);
        return true;
    case MODEM_FAILED:
    case MODEM_STATE_COUNT:
        break;
    }
    return false;
}

void modem_poll(modem_t *m, uint32_t now_ms)
{
    unsigned pass;

    if (m->cmd.active && elapsed(now_ms, m->cmd.sent_at, m->cfg.cmd_timeout_ms)) {
        m->cmd.active = false;
        m->stats.timeouts++;
        if (m->cmd.owner == m->state) {
            command_failed(m, FAIL_TIMEOUT, now_ms);
        } else if (m->cmd.is_data) {
            m->stats.data_failed++;
        }
    }
    if (m->cmd.active) {
        return; /* one command at a time */
    }
    if (m->state == MODEM_READY && m->data_pending && !m->cmd.retry) {
        send_data(m, now_ms);
        return;
    }
    /* Bounded: at most BACKOFF -> POWER_UP -> PROBING -> send "AT". */
    for (pass = 0u; pass < 3u && run_timer(m, now_ms); pass++) {
    }
}

bool modem_send_data(modem_t *m, const uint8_t *data, size_t len)
{
    if (m->state != MODEM_READY || m->data_pending || len == 0u || len > MODEM_DATA_MAX) {
        return false;
    }
    memcpy(m->data, data, len);
    m->data_len = len;
    m->data_pending = true;
    return true;
}

modem_state_t modem_state(const modem_t *m) { return m->state; }
modem_reason_t modem_reason(const modem_t *m) { return m->reason; }
const modem_stats_t *modem_stats(const modem_t *m) { return &m->stats; }
bool modem_is_roaming(const modem_t *m) { return m->roaming; }
bool modem_data_busy(const modem_t *m) { return m->data_pending; }
uint32_t modem_backoff_ms(const modem_t *m) { return m->backoff_ms; }

const char *modem_state_name(modem_state_t s)
{
    switch (s) {
    case MODEM_POWER_UP:    return "POWER_UP";
    case MODEM_PROBING:     return "PROBING";
    case MODEM_CONFIGURING: return "CONFIGURING";
    case MODEM_SIM_CHECK:   return "SIM_CHECK";
    case MODEM_REGISTERING: return "REGISTERING";
    case MODEM_READY:       return "READY";
    case MODEM_BACKOFF:     return "BACKOFF";
    case MODEM_FAILED:      return "FAILED";
    case MODEM_STATE_COUNT: break;
    }
    return "?";
}

const char *modem_reason_name(modem_reason_t r)
{
    switch (r) {
    case MODEM_REASON_NONE:          return "none";
    case MODEM_REASON_START:         return "start";
    case MODEM_REASON_NO_RESPONSE:   return "no-response";
    case MODEM_REASON_COMMAND_ERROR: return "command-error";
    case MODEM_REASON_SIM_ERROR:     return "sim-error";
    case MODEM_REASON_SIM_LOCKED:    return "sim-locked";
    case MODEM_REASON_REG_DENIED:    return "reg-denied";
    case MODEM_REASON_REG_TIMEOUT:   return "reg-timeout";
    case MODEM_REASON_LINK_LOST:     return "link-lost";
    case MODEM_REASON_COUNT:         break;
    }
    return "?";
}
