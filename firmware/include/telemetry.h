/*
 * telemetry.h - fixed-size binary telemetry frame with a CRC-16.
 *
 * Frame layout (17 bytes, all multi-byte fields big-endian):
 *
 *   offset size field
 *   ------ ---- ---------------------------------------------------------
 *      0     1  magic 0xA5 (lets a receiver resynchronise on a byte stream)
 *      1     1  version (TELEMETRY_VERSION)
 *      2     2  sequence number, wraps at 65535 (gaps show lost frames)
 *      4     4  device uptime in seconds
 *      8     2  temperature, signed, 0.01 degC
 *     10     2  relative humidity, 0.01 %RH (0..10000)
 *     12     2  supply voltage, mV
 *     14     1  flags (TELEMETRY_FLAG_*)
 *     15     2  CRC-16/CCITT-FALSE over bytes 0..14
 *
 * The frame is written byte by byte with shifts, never by copying a struct,
 * so the result does not depend on the compiler's padding or the CPU's
 * endianness. Integers in fixed-point units avoid floating point on small
 * MCUs and give an exact round trip.
 */
#ifndef TELEMETRY_H
#define TELEMETRY_H

#include <stddef.h>
#include <stdint.h>

#define TELEMETRY_MAGIC     0xA5u
#define TELEMETRY_VERSION   1u
#define TELEMETRY_FRAME_LEN 17u

#define TELEMETRY_FLAG_SENSOR_FAULT 0x01u /* last reading failed; values stale */
#define TELEMETRY_FLAG_LOW_BATTERY  0x02u
#define TELEMETRY_FLAG_ROAMING      0x04u

#define TELEMETRY_HUMIDITY_MAX 10000u /* 100.00 %RH */

typedef struct telemetry_sample {
    uint16_t seq;
    uint32_t uptime_s;
    int16_t temp_centi_c;
    uint16_t humidity_centi_pct;
    uint16_t supply_mv;
    uint8_t flags;
} telemetry_sample_t;

typedef enum {
    TELEMETRY_OK,
    TELEMETRY_BAD_LENGTH,
    TELEMETRY_BAD_MAGIC,
    TELEMETRY_BAD_VERSION,
    TELEMETRY_BAD_CRC,
    TELEMETRY_BAD_RANGE
} telemetry_status_t;

/* CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, no reflection, no final XOR.
 * Check value: crc16_ccitt_false("123456789", 9) == 0x29B1.
 * crc16_update lets a long message be fed in pieces: start with
 * CRC16_CCITT_FALSE_INIT and pass the previous result back in. */
#define CRC16_CCITT_FALSE_INIT 0xFFFFu
uint16_t crc16_update(uint16_t crc, const uint8_t *data, size_t len);
uint16_t crc16_ccitt_false(const uint8_t *data, size_t len);

/* Encode into out (at least TELEMETRY_FRAME_LEN bytes). Returns the frame
 * length, or 0 if out is too small. */
size_t telemetry_encode(const telemetry_sample_t *s, uint8_t *out, size_t out_len);

/* Validate and decode a frame. *s is written only on TELEMETRY_OK. */
telemetry_status_t telemetry_decode(const uint8_t *frame, size_t len, telemetry_sample_t *s);

const char *telemetry_status_name(telemetry_status_t st);

#endif /* TELEMETRY_H */
