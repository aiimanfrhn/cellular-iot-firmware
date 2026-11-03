/* telemetry.c - CRC-16/CCITT-FALSE and the telemetry frame. See telemetry.h. */
#include "telemetry.h"

uint16_t crc16_update(uint16_t crc, const uint8_t *data, size_t len)
{
    size_t i;

    /* Bitwise, MSB first: 8 shifts per byte, no table. A 512-byte table
     * would be about 8x faster; at 17 bytes per frame the flash is worth
     * more than the cycles. */
    for (i = 0u; i < len; i++) {
        unsigned bit;
        crc = (uint16_t)(crc ^ ((uint16_t)data[i] << 8));
        for (bit = 0u; bit < 8u; bit++) {
            if ((crc & 0x8000u) != 0u) {
                crc = (uint16_t)((crc << 1) ^ 0x1021u);
            } else {
                crc = (uint16_t)(crc << 1);
            }
        }
    }
    return crc;
}

uint16_t crc16_ccitt_false(const uint8_t *data, size_t len)
{
    return crc16_update(CRC16_CCITT_FALSE_INIT, data, len);
}

static void put_u16(uint8_t *p, uint16_t v)
{
    p[0] = (uint8_t)(v >> 8);
    p[1] = (uint8_t)(v & 0xFFu);
}

static void put_u32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)((v >> 16) & 0xFFu);
    p[2] = (uint8_t)((v >> 8) & 0xFFu);
    p[3] = (uint8_t)(v & 0xFFu);
}

static uint16_t get_u16(const uint8_t *p)
{
    return (uint16_t)(((uint16_t)p[0] << 8) | p[1]);
}

static uint32_t get_u32(const uint8_t *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | p[3];
}

size_t telemetry_encode(const telemetry_sample_t *s, uint8_t *out, size_t out_len)
{
    if (out_len < TELEMETRY_FRAME_LEN) {
        return 0u;
    }
    out[0] = TELEMETRY_MAGIC;
    out[1] = TELEMETRY_VERSION;
    put_u16(&out[2], s->seq);
    put_u32(&out[4], s->uptime_s);
    /* int16 -> uint16 is well defined (modulo 2^16): two's complement on
     * the wire whatever the host's representation. */
    put_u16(&out[8], (uint16_t)s->temp_centi_c);
    put_u16(&out[10], s->humidity_centi_pct);
    put_u16(&out[12], s->supply_mv);
    out[14] = s->flags;
    put_u16(&out[15], crc16_ccitt_false(out, TELEMETRY_FRAME_LEN - 2u));
    return TELEMETRY_FRAME_LEN;
}

telemetry_status_t telemetry_decode(const uint8_t *frame, size_t len, telemetry_sample_t *s)
{
    uint16_t raw_temp;
    telemetry_sample_t tmp;

    if (len != TELEMETRY_FRAME_LEN) {
        return TELEMETRY_BAD_LENGTH;
    }
    if (frame[0] != TELEMETRY_MAGIC) {
        return TELEMETRY_BAD_MAGIC;
    }
    if (frame[1] != TELEMETRY_VERSION) {
        return TELEMETRY_BAD_VERSION;
    }
    /* Check the CRC before trusting any field. */
    if (crc16_ccitt_false(frame, TELEMETRY_FRAME_LEN - 2u) != get_u16(&frame[15])) {
        return TELEMETRY_BAD_CRC;
    }
    tmp.seq = get_u16(&frame[2]);
    tmp.uptime_s = get_u32(&frame[4]);
    raw_temp = get_u16(&frame[8]);
    /* uint16 -> int16 without implementation-defined conversion */
    tmp.temp_centi_c = raw_temp <= 0x7FFFu ? (int16_t)raw_temp
                                           : (int16_t)(-(int32_t)(0x10000u - raw_temp));
    tmp.humidity_centi_pct = get_u16(&frame[10]);
    tmp.supply_mv = get_u16(&frame[12]);
    tmp.flags = frame[14];
    if (tmp.humidity_centi_pct > TELEMETRY_HUMIDITY_MAX) {
        return TELEMETRY_BAD_RANGE;
    }
    *s = tmp;
    return TELEMETRY_OK;
}

const char *telemetry_status_name(telemetry_status_t st)
{
    switch (st) {
    case TELEMETRY_OK:          return "ok";
    case TELEMETRY_BAD_LENGTH:  return "bad-length";
    case TELEMETRY_BAD_MAGIC:   return "bad-magic";
    case TELEMETRY_BAD_VERSION: return "bad-version";
    case TELEMETRY_BAD_CRC:     return "bad-crc";
    case TELEMETRY_BAD_RANGE:   return "bad-range";
    }
    return "unknown";
}
