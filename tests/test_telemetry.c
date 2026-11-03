/* test_telemetry.c - CRC-16/CCITT-FALSE and the telemetry frame. */
#include "telemetry.h"
#include "test_harness.h"

static void test_crc_known_vectors(void)
{
    const uint8_t check[] = "123456789";
    const uint8_t a[] = "A";

    CHECK_EQ(crc16_ccitt_false(check, 9u), 0x29B1);  /* the standard check value */
    CHECK_EQ(crc16_ccitt_false(check, 0u), 0xFFFF);  /* empty input = init */
    CHECK_EQ(crc16_ccitt_false(a, 1u), 0xB915);
}

static void test_crc_incremental_matches_one_shot(void)
{
    const uint8_t msg[] = "123456789";
    uint16_t crc = CRC16_CCITT_FALSE_INIT;

    crc = crc16_update(crc, msg, 4u);
    crc = crc16_update(crc, msg + 4, 5u);
    CHECK_EQ(crc, 0x29B1);
}

static telemetry_sample_t example(void)
{
    telemetry_sample_t s;
    s.seq = 0x1234u;
    s.uptime_s = 0x00ABCDEFu;
    s.temp_centi_c = -1234; /* -12.34 degC */
    s.humidity_centi_pct = 5678u;
    s.supply_mv = 3600u;
    s.flags = TELEMETRY_FLAG_ROAMING;
    return s;
}

static void test_encode_layout_is_big_endian(void)
{
    telemetry_sample_t s = example();
    uint8_t f[TELEMETRY_FRAME_LEN];

    CHECK_EQ(telemetry_encode(&s, f, sizeof f), TELEMETRY_FRAME_LEN);
    CHECK_EQ(f[0], 0xA5);
    CHECK_EQ(f[1], 1);
    CHECK_EQ(f[2], 0x12);
    CHECK_EQ(f[3], 0x34);
    CHECK_EQ(f[4], 0x00);
    CHECK_EQ(f[5], 0xAB);
    CHECK_EQ(f[7], 0xEF);
    CHECK_EQ(f[8], 0xFB); /* -1234 = 0xFB2E */
    CHECK_EQ(f[9], 0x2E);
    CHECK_EQ(f[14], TELEMETRY_FLAG_ROAMING);
    CHECK_EQ((f[15] << 8) | f[16], crc16_ccitt_false(f, 15u));
}

static void test_round_trip(void)
{
    telemetry_sample_t in = example();
    telemetry_sample_t out;
    uint8_t f[TELEMETRY_FRAME_LEN];

    memset(&out, 0, sizeof out);
    telemetry_encode(&in, f, sizeof f);
    CHECK_EQ(telemetry_decode(f, sizeof f, &out), TELEMETRY_OK);
    CHECK_EQ(out.seq, in.seq);
    CHECK_EQ(out.uptime_s, in.uptime_s);
    CHECK_EQ(out.temp_centi_c, in.temp_centi_c);
    CHECK_EQ(out.humidity_centi_pct, in.humidity_centi_pct);
    CHECK_EQ(out.supply_mv, in.supply_mv);
    CHECK_EQ(out.flags, in.flags);

    in.temp_centi_c = -32768; /* extremes survive too */
    in.uptime_s = 0xFFFFFFFFu;
    telemetry_encode(&in, f, sizeof f);
    CHECK_EQ(telemetry_decode(f, sizeof f, &out), TELEMETRY_OK);
    CHECK_EQ(out.temp_centi_c, -32768);
    CHECK_EQ(out.uptime_s, 0xFFFFFFFFu);
}

static void test_decode_rejects_damage(void)
{
    telemetry_sample_t s = example();
    telemetry_sample_t out;
    uint8_t f[TELEMETRY_FRAME_LEN];
    uint8_t small[4];
    unsigned byte, bit;
    int undetected = 0;

    memset(&out, 0, sizeof out);
    CHECK_EQ(telemetry_encode(&s, small, sizeof small), 0); /* buffer too small */
    telemetry_encode(&s, f, sizeof f);
    CHECK_EQ(telemetry_decode(f, sizeof f - 1u, &out), TELEMETRY_BAD_LENGTH);

    f[0] ^= 0xFFu;
    CHECK_EQ(telemetry_decode(f, sizeof f, &out), TELEMETRY_BAD_MAGIC);
    f[0] ^= 0xFFu;
    f[1] = 2u;
    CHECK_EQ(telemetry_decode(f, sizeof f, &out), TELEMETRY_BAD_VERSION);
    f[1] = TELEMETRY_VERSION;

    /* Every single-bit error in the protected bytes is caught by the CRC. */
    for (byte = 2u; byte < TELEMETRY_FRAME_LEN; byte++) {
        for (bit = 0u; bit < 8u; bit++) {
            f[byte] ^= (uint8_t)(1u << bit);
            if (telemetry_decode(f, sizeof f, &out) != TELEMETRY_BAD_CRC) undetected++;
            f[byte] ^= (uint8_t)(1u << bit);
        }
    }
    CHECK_EQ(undetected, 0);
    CHECK_EQ(telemetry_decode(f, sizeof f, &out), TELEMETRY_OK);

    s.humidity_centi_pct = 10001u; /* valid CRC, impossible value */
    telemetry_encode(&s, f, sizeof f);
    CHECK_EQ(telemetry_decode(f, sizeof f, &out), TELEMETRY_BAD_RANGE);
    CHECK_STR(telemetry_status_name(TELEMETRY_BAD_CRC), "bad-crc");
}

void run_telemetry_tests(void)
{
    RUN_TEST(test_crc_known_vectors);
    RUN_TEST(test_crc_incremental_matches_one_shot);
    RUN_TEST(test_encode_layout_is_big_endian);
    RUN_TEST(test_round_trip);
    RUN_TEST(test_decode_rejects_damage);
}
