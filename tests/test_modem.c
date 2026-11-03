/*
 * test_modem.c - the modem state machine against a scripted fake modem.
 *
 * The fixture is the HAL: it records every byte the driver writes and every
 * power change, and owns a fake millisecond clock. Tests advance the clock,
 * feed response bytes and check the commands and states that result. The
 * timings are shortened (100 ms instead of seconds) only to keep the
 * numbers readable; the logic does not depend on them.
 */
#include "modem.h"
#include "test_harness.h"

typedef struct fixture {
    modem_t m;
    uint32_t now;
    char tx[2048];
    size_t tx_len;
    int power_on;
    int power_off;
    int transitions;
    modem_state_t to;
    modem_reason_t why;
} fixture_t;

static fixture_t fx;

static void fake_write(void *ctx, const uint8_t *data, size_t len)
{
    fixture_t *f = ctx;
    size_t i;

    for (i = 0u; i < len && f->tx_len + 1u < sizeof f->tx; i++) {
        f->tx[f->tx_len++] = (char)data[i];
    }
    f->tx[f->tx_len] = '\0';
}

static void fake_power(void *ctx, bool on)
{
    fixture_t *f = ctx;
    if (on) f->power_on++; else f->power_off++;
}

static void on_state(void *ctx, modem_state_t from, modem_state_t to, modem_reason_t why,
                     uint32_t now_ms)
{
    fixture_t *f = ctx;
    (void)from;
    (void)now_ms;
    f->transitions++;
    f->to = to;
    f->why = why;
}

static modem_config_t test_config(void)
{
    modem_config_t c;
    modem_default_config(&c);
    c.boot_ms = 100u;
    c.cmd_timeout_ms = 100u;
    c.cmd_attempts = 3u;
    c.retry_delay_ms = 50u;
    c.reg_poll_ms = 200u;
    c.reg_timeout_ms = 2000u;
    c.health_poll_ms = 1000u;
    c.backoff_base_ms = 100u;
    c.backoff_max_ms = 800u;
    c.max_recoveries = 3u;
    return c;
}

static void start_at(const modem_config_t *cfg, uint32_t now)
{
    modem_hal_t hal;

    memset(&fx, 0, sizeof fx);
    fx.now = now;
    hal.ctx = &fx;
    hal.write = fake_write;
    hal.set_power = fake_power;
    modem_init(&fx.m, cfg, &hal, on_state, &fx, fx.now);
}

static void start(void)
{
    modem_config_t c = test_config();
    start_at(&c, 0u);
}

static void advance(uint32_t ms)
{
    while (ms-- > 0u) {
        fx.now++;
        modem_poll(&fx.m, fx.now);
    }
}

/* Return everything written since the last call, then forget it. */
static const char *take_tx(void)
{
    static char copy[sizeof fx.tx];
    memcpy(copy, fx.tx, fx.tx_len + 1u);
    fx.tx_len = 0u;
    fx.tx[0] = '\0';
    return copy;
}

static void reply(const char *s)
{
    modem_rx(&fx.m, (const uint8_t *)s, strlen(s), fx.now);
    modem_poll(&fx.m, fx.now);
}

/* Count occurrences of needle in the TX log without consuming it. */
static int count_tx(const char *needle)
{
    int n = 0;
    const char *p = fx.tx;
    while ((p = strstr(p, needle)) != NULL) {
        n++;
        p += strlen(needle);
    }
    return n;
}

static modem_state_t state(void)
{
    return modem_state(&fx.m);
}

/* Drive a freshly started modem to READY with a well-behaved modem. */
static void bring_up(void)
{
    uint32_t t;

    for (t = 0u; t < 1000u && fx.tx_len == 0u; t++) {
        advance(1u); /* wait out the boot delay */
    }
    CHECK_STR(take_tx(), "AT\r");
    reply("\r\nOK\r\n");
    advance(1u);
    CHECK_STR(take_tx(), "ATE0\r");
    reply("\r\nOK\r\n");
    advance(1u);
    CHECK_STR(take_tx(), "AT+CMEE=1\r");
    reply("\r\nOK\r\n");
    advance(1u);
    CHECK_STR(take_tx(), "AT+CEREG=1\r");
    reply("\r\nOK\r\n");
    advance(1u);
    CHECK_STR(take_tx(), "AT+CPIN?\r");
    reply("\r\n+CPIN: READY\r\n\r\nOK\r\n");
    advance(1u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
    reply("\r\n+CEREG: 1,1\r\n\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_READY);
}

/* ---- happy path -------------------------------------------------------- */

static void test_happy_path_reaches_ready(void)
{
    start();
    CHECK_EQ(state(), MODEM_POWER_UP);
    CHECK_EQ(fx.power_on, 1);
    advance(99u);
    CHECK_STR(take_tx(), ""); /* nothing until the modem has booted */
    advance(1u);
    CHECK_EQ(fx.tx_len, 3); /* "AT\r" at exactly boot_ms */
    bring_up();
    CHECK(!modem_is_roaming(&fx.m));
    CHECK_EQ(modem_stats(&fx.m)->retries, 0);
    CHECK_EQ(modem_stats(&fx.m)->timeouts, 0);
}

static void test_echo_before_ate0_is_ignored(void)
{
    start();
    advance(101u);
    CHECK_STR(take_tx(), "AT\r");
    reply("AT\r\r\nOK\r\n"); /* echo on: the modem repeats the command */
    advance(1u);
    CHECK_STR(take_tx(), "ATE0\r");
    reply("ATE0\r\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_CONFIGURING);
    advance(1u);
    CHECK_STR(take_tx(), "AT+CMEE=1\r");
}

static void test_response_split_byte_by_byte(void)
{
    const char *resp = "\r\n+CPIN: READY\r\n\r\nOK\r\n";
    size_t i;

    start();
    advance(101u);
    reply("OK\r\n");
    advance(1u);
    reply("OK\r\n");
    advance(1u);
    reply("OK\r\n");
    advance(1u);
    reply("OK\r\n");
    advance(1u);
    CHECK_STR(take_tx(), "AT\rATE0\rAT+CMEE=1\rAT+CEREG=1\rAT+CPIN?\r");
    for (i = 0u; resp[i] != '\0'; i++) {
        modem_rx(&fx.m, (const uint8_t *)&resp[i], 1u, fx.now);
        advance(1u);
    }
    CHECK_EQ(state(), MODEM_REGISTERING);
}

static void test_roaming_registration(void)
{
    start();
    advance(101u);
    reply("OK\r\n");
    advance(1u);
    reply("OK\r\n");
    advance(1u);
    reply("OK\r\n");
    advance(1u);
    reply("OK\r\n");
    advance(1u);
    reply("+CPIN: READY\r\nOK\r\n");
    advance(1u);
    reply("+CEREG: 2,5,\"1A2B\",\"01A2D3F4\",9\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_READY);
    CHECK(modem_is_roaming(&fx.m));
}

/* ---- timeouts, retries, backoff ---------------------------------------- */

static void test_probe_timeout_retries_then_backs_off(void)
{
    start();
    advance(101u);
    CHECK_EQ(count_tx("AT\r"), 1);
    advance(100u + 50u); /* timeout, then the retry delay */
    CHECK_EQ(count_tx("AT\r"), 2);
    advance(150u);
    CHECK_EQ(count_tx("AT\r"), 3);
    CHECK_EQ(state(), MODEM_PROBING);
    advance(100u); /* third timeout: out of attempts */
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_NO_RESPONSE);
    CHECK_EQ(fx.power_off, 1);
    CHECK_EQ(modem_stats(&fx.m)->timeouts, 3);
    CHECK_EQ(modem_stats(&fx.m)->retries, 2);
    CHECK_EQ(modem_backoff_ms(&fx.m), 100);
}

static void test_late_reply_after_timeout_is_ignored(void)
{
    start();
    advance(101u);
    take_tx();
    advance(100u); /* first attempt timed out */
    reply("OK\r\n"); /* arrives too late, no command in flight */
    CHECK_EQ(state(), MODEM_PROBING);
    CHECK_EQ(modem_stats(&fx.m)->ignored, 1);
    advance(50u);
    CHECK_STR(take_tx(), "AT\r"); /* the retry */
    reply("OK\r\n");
    CHECK_EQ(state(), MODEM_CONFIGURING);
}

static void test_backoff_doubles_and_caps(void)
{
    modem_config_t c = test_config();

    CHECK_EQ(modem_backoff_for(&c, 1u), 100);
    CHECK_EQ(modem_backoff_for(&c, 2u), 200);
    CHECK_EQ(modem_backoff_for(&c, 3u), 400);
    CHECK_EQ(modem_backoff_for(&c, 4u), 800);
    CHECK_EQ(modem_backoff_for(&c, 5u), 800);
    CHECK_EQ(modem_backoff_for(&c, 1000u), 800);
    /* no overflow even when doubling would pass 2^32 */
    c.backoff_base_ms = 0x80000001u;
    c.backoff_max_ms = 0xFFFFFFF0u;
    CHECK_EQ(modem_backoff_for(&c, 2u), 0xFFFFFFF0u);
    c.backoff_base_ms = 3000u;
    c.backoff_max_ms = 1000u; /* base above the cap: the cap wins */
    CHECK_EQ(modem_backoff_for(&c, 1u), 1000);
}

static void test_unresponsive_modem_gives_up_after_bounded_attempts(void)
{
    uint32_t t;

    start();
    for (t = 0u; t < 60000u && state() != MODEM_FAILED; t++) {
        advance(1u);
    }
    CHECK_EQ(state(), MODEM_FAILED);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_NO_RESPONSE);
    /* (1 first try + 3 recoveries) x 3 attempts, and not one more */
    CHECK_EQ(count_tx("AT\r"), 4 * 3);
    CHECK_EQ(modem_stats(&fx.m)->recoveries, 3);
    CHECK_EQ(fx.power_on, 4);
    /* boot + 3 x (3 attempts + 2 delays) per cycle + backoffs 100+200+400 */
    CHECK_EQ(fx.now, 4u * (100u + 3u * 100u + 2u * 50u) + 700u);
    take_tx();
    advance(100000u);
    CHECK_STR(take_tx(), ""); /* FAILED is quiet */
}

static void test_backoff_resets_after_success(void)
{
    start();
    advance(101u + 3u * 100u + 2u * 50u); /* first cycle fails */
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_backoff_ms(&fx.m), 100);
    advance(100u); /* backoff over: power up again */
    CHECK_EQ(state(), MODEM_POWER_UP);
    take_tx();
    bring_up();
    CHECK_EQ(fx.m.consecutive_recoveries, 0);
    /* a later failure starts again from the base delay */
    reply("+CEREG: 0\r\n");
    CHECK_EQ(state(), MODEM_REGISTERING);
    while (state() == MODEM_REGISTERING) {
        advance(1u); /* no answers: the poll times out three times */
    }
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_NO_RESPONSE);
    CHECK_EQ(modem_backoff_ms(&fx.m), 100);
}

/* ---- error results ----------------------------------------------------- */

/* Start and answer the probe and configuration: AT+CPIN? is in flight. */
static void to_sim_check(void)
{
    int i;

    start();
    advance(101u);
    for (i = 0; i < 4; i++) {
        reply("OK\r\n");
        advance(1u);
    }
    CHECK_EQ(state(), MODEM_SIM_CHECK);
    CHECK_STR(take_tx(), "AT\rATE0\rAT+CMEE=1\rAT+CEREG=1\rAT+CPIN?\r");
}

static void test_error_on_config_retried_then_recovery(void)
{
    start();
    advance(101u);
    reply("OK\r\n");
    advance(1u);
    take_tx();
    reply("ERROR\r\n"); /* ATE0 refused */
    advance(50u);
    CHECK_STR(take_tx(), "ATE0\r");
    reply("ERROR\r\n");
    advance(50u);
    reply("ERROR\r\n");
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_COMMAND_ERROR);
    CHECK_EQ(modem_stats(&fx.m)->errors, 3);
}

static void test_no_sim_cme_error(void)
{
    int i;

    to_sim_check();
    for (i = 0; i < 3; i++) {
        reply("\r\n+CME ERROR: 10\r\n"); /* SIM not inserted */
        if (i < 2) {
            advance(50u);
            CHECK_STR(take_tx(), "AT+CPIN?\r");
        }
    }
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_SIM_ERROR);
    CHECK_EQ(modem_stats(&fx.m)->last_cme, 10);
    CHECK_EQ(modem_stats(&fx.m)->retries, 2);
}

static void test_sim_locked_is_not_retried(void)
{
    to_sim_check();
    reply("+CPIN: SIM PIN\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_FAILED);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_SIM_LOCKED);
    CHECK_EQ(fx.power_off, 1);
    advance(10000u);
    CHECK_STR(take_tx(), "");
}

static void test_cpin_ok_without_info_is_retried(void)
{
    to_sim_check();
    reply("OK\r\n"); /* +CPIN: line lost */
    CHECK_EQ(state(), MODEM_SIM_CHECK);
    advance(50u);
    CHECK_STR(take_tx(), "AT+CPIN?\r");
    reply("+CPIN: READY\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_REGISTERING);
}

/* ---- registration ------------------------------------------------------ */

static void to_registering(void)
{
    int i;

    start();
    advance(101u);
    for (i = 0; i < 4; i++) {
        reply("OK\r\n");
        advance(1u);
    }
    reply("+CPIN: READY\r\nOK\r\n");
    advance(1u);
    CHECK_EQ(state(), MODEM_REGISTERING);
    CHECK_STR(take_tx(), "AT\rATE0\rAT+CMEE=1\rAT+CEREG=1\rAT+CPIN?\rAT+CEREG?\r");
}

static void test_searching_polls_until_registered(void)
{
    to_registering();
    reply("+CEREG: 1,2\r\nOK\r\n"); /* searching */
    advance(199u);
    CHECK_STR(take_tx(), "");
    advance(1u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
    reply("+CEREG: 1,2\r\nOK\r\n");
    advance(200u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
    reply("+CEREG: 1,1\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_READY);
}

static void test_registration_urc_between_polls(void)
{
    to_registering();
    reply("+CEREG: 1,2\r\nOK\r\n");
    advance(50u);
    reply("\r\n+CEREG: 1\r\n"); /* URC: registered */
    CHECK_EQ(state(), MODEM_READY);
    CHECK_EQ(modem_stats(&fx.m)->urcs, 1);
}

static void test_urc_lookalike_during_cereg_query(void)
{
    to_registering();
    /* A URC slips in before the read response; both start "+CEREG:". */
    reply("\r\n+CEREG: 2\r\n\r\n+CEREG: 1,1\r\n\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_READY);
    CHECK_EQ(modem_stats(&fx.m)->urcs, 1);
}

static void test_registration_denied_recovers_after_power_cycle(void)
{
    to_registering();
    reply("+CEREG: 1,3\r\nOK\r\n"); /* denied */
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_REG_DENIED);
    advance(100u);
    CHECK_EQ(state(), MODEM_POWER_UP);
    CHECK_EQ(fx.power_on, 2);
    take_tx();
    bring_up(); /* this time the network accepts us */
    CHECK_EQ(modem_stats(&fx.m)->recoveries, 1);
}

static void test_registration_timeout(void)
{
    uint32_t t;

    to_registering();
    for (t = 0u; t < 5000u && state() == MODEM_REGISTERING; t++) {
        if (fx.tx_len != 0u) {
            take_tx();
            reply("+CEREG: 1,2\r\nOK\r\n"); /* searching forever */
        }
        advance(1u);
    }
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_REG_TIMEOUT);
    /* gave up at the first poll answer on or after reg_timeout_ms */
    CHECK(fx.now - fx.m.reg_started >= 2000u);
    CHECK(fx.now - fx.m.reg_started <= 2000u + 200u + 1u);
}

static void test_malformed_cereg_is_retried(void)
{
    to_registering();
    reply("+CEREG: banana\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_REGISTERING);
    CHECK_EQ(modem_stats(&fx.m)->retries, 1);
    advance(50u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
    reply("+CEREG: 0,1\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_READY);
}

/* ---- in service: link loss and health checks --------------------------- */

static void test_urc_link_loss_and_soft_recovery(void)
{
    start();
    bring_up();
    reply("\r\n+CEREG: 2\r\n"); /* lost the cell, searching */
    CHECK_EQ(state(), MODEM_REGISTERING);
    CHECK_EQ(fx.why, MODEM_REASON_LINK_LOST);
    advance(1u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
    reply("+CEREG: 1,2\r\nOK\r\n");
    advance(100u);
    reply("\r\n+CEREG: 1\r\n"); /* back */
    CHECK_EQ(state(), MODEM_READY);
    CHECK_EQ(fx.power_off, 0); /* no power cycle was needed */
}

static void test_link_loss_without_return_forces_full_reconnect(void)
{
    uint32_t t;

    start();
    bring_up();
    reply("\r\n+CEREG: 0\r\n");
    for (t = 0u; t < 5000u && state() == MODEM_REGISTERING; t++) {
        if (fx.tx_len != 0u) {
            take_tx();
            reply("+CEREG: 1,0\r\nOK\r\n");
        }
        advance(1u);
    }
    CHECK_EQ(state(), MODEM_BACKOFF);
    advance(100u);
    take_tx();
    bring_up();
    CHECK_EQ(fx.power_on, 2);
}

static void test_health_check_detects_silent_deregistration(void)
{
    start();
    bring_up();
    advance(999u);
    CHECK_STR(take_tx(), "");
    advance(1u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
    reply("+CEREG: 1,1\r\nOK\r\n"); /* still fine */
    advance(1000u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
    reply("+CEREG: 1,4\r\nOK\r\n"); /* unknown: out of coverage */
    CHECK_EQ(state(), MODEM_REGISTERING);
    CHECK_EQ(fx.why, MODEM_REASON_LINK_LOST);
}

static void test_health_check_detects_dead_modem(void)
{
    start();
    bring_up();
    advance(1000u + 3u * 100u + 2u * 50u);
    CHECK_EQ(state(), MODEM_BACKOFF);
    CHECK_EQ(modem_reason(&fx.m), MODEM_REASON_NO_RESPONSE);
    CHECK_EQ(count_tx("AT+CEREG?\r"), 3);
}

static void test_stale_response_after_state_change_is_discarded(void)
{
    start();
    bring_up();
    advance(1000u);
    CHECK_STR(take_tx(), "AT+CEREG?\r"); /* health check in flight */
    reply("\r\n+CEREG: 0\r\n");          /* URC: lost */
    CHECK_EQ(state(), MODEM_REGISTERING);
    CHECK_STR(take_tx(), "");            /* waits: one command at a time */
    reply("+CEREG: 1,1\r\nOK\r\n");      /* old answer from before the URC */
    CHECK_EQ(state(), MODEM_REGISTERING);
    advance(1u);
    CHECK_STR(take_tx(), "AT+CEREG?\r"); /* asks again */
}

static void test_noise_between_responses(void)
{
    char longline[AT_LINE_MAX + 20];

    memset(longline, 'Z', sizeof longline - 3u);
    memcpy(&longline[sizeof longline - 3u], "\r\n", 3u);
    to_registering();
    reply("\r\n\x01\x02garbage\x7f\r\n");
    reply(longline);
    reply("RING-ish noise\r\n+CGEV: ME PDN ACT 1\r\n");
    reply("+CEREG: 0,1\r\nOK\r\n");
    CHECK_EQ(state(), MODEM_READY);
    CHECK_EQ(modem_stats(&fx.m)->invalid, 1);
    CHECK_EQ(modem_stats(&fx.m)->overlong, 1);
    CHECK_EQ(modem_stats(&fx.m)->ignored, 1);
    CHECK_EQ(modem_stats(&fx.m)->urcs, 1);
}

static void test_clock_wraparound(void)
{
    modem_config_t c = test_config();

    start_at(&c, 0xFFFFFFC0u); /* the 32-bit ms counter wraps during bring-up */
    bring_up();
    CHECK(fx.now < 0x1000u);
    advance(1000u);
    CHECK_STR(take_tx(), "AT+CEREG?\r");
}

/* ---- data -------------------------------------------------------------- */

static void test_send_data_formats_csodcp(void)
{
    const uint8_t payload[] = {0x01, 0xA2, 0xFF};
    uint8_t big[MODEM_DATA_MAX + 1u] = {0};

    start();
    CHECK(!modem_send_data(&fx.m, payload, sizeof payload)); /* not READY */
    bring_up();
    CHECK(!modem_send_data(&fx.m, payload, 0u));
    CHECK(!modem_send_data(&fx.m, big, sizeof big));
    CHECK(modem_send_data(&fx.m, payload, sizeof payload));
    CHECK(!modem_send_data(&fx.m, payload, sizeof payload)); /* busy */
    advance(1u);
    CHECK_STR(take_tx(), "AT+CSODCP=1,3,\"01A2FF\"\r");
    reply("OK\r\n");
    CHECK_EQ(modem_stats(&fx.m)->data_sent, 1);
    CHECK(!modem_data_busy(&fx.m));
}

static void test_send_data_failure_is_not_retried(void)
{
    const uint8_t payload[] = {0x42};

    start();
    bring_up();
    CHECK(modem_send_data(&fx.m, payload, 1u));
    advance(1u);
    take_tx();
    reply("+CME ERROR: 100\r\n");
    CHECK_EQ(modem_stats(&fx.m)->data_failed, 1);
    CHECK_EQ(state(), MODEM_READY);
    CHECK(modem_send_data(&fx.m, payload, 1u));
    advance(1u + 100u + 60u); /* times out */
    CHECK_EQ(count_tx("AT+CSODCP"), 1); /* once, no retry */
    CHECK_EQ(modem_stats(&fx.m)->data_failed, 2);
    CHECK_EQ(state(), MODEM_READY);
}

void run_modem_tests(void)
{
    RUN_TEST(test_happy_path_reaches_ready);
    RUN_TEST(test_echo_before_ate0_is_ignored);
    RUN_TEST(test_response_split_byte_by_byte);
    RUN_TEST(test_roaming_registration);
    RUN_TEST(test_probe_timeout_retries_then_backs_off);
    RUN_TEST(test_late_reply_after_timeout_is_ignored);
    RUN_TEST(test_backoff_doubles_and_caps);
    RUN_TEST(test_unresponsive_modem_gives_up_after_bounded_attempts);
    RUN_TEST(test_backoff_resets_after_success);
    RUN_TEST(test_error_on_config_retried_then_recovery);
    RUN_TEST(test_no_sim_cme_error);
    RUN_TEST(test_sim_locked_is_not_retried);
    RUN_TEST(test_cpin_ok_without_info_is_retried);
    RUN_TEST(test_searching_polls_until_registered);
    RUN_TEST(test_registration_urc_between_polls);
    RUN_TEST(test_urc_lookalike_during_cereg_query);
    RUN_TEST(test_registration_denied_recovers_after_power_cycle);
    RUN_TEST(test_registration_timeout);
    RUN_TEST(test_malformed_cereg_is_retried);
    RUN_TEST(test_urc_link_loss_and_soft_recovery);
    RUN_TEST(test_link_loss_without_return_forces_full_reconnect);
    RUN_TEST(test_health_check_detects_silent_deregistration);
    RUN_TEST(test_health_check_detects_dead_modem);
    RUN_TEST(test_stale_response_after_state_change_is_discarded);
    RUN_TEST(test_noise_between_responses);
    RUN_TEST(test_clock_wraparound);
    RUN_TEST(test_send_data_formats_csodcp);
    RUN_TEST(test_send_data_failure_is_not_retried);
}
