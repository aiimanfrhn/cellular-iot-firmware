/*
 * hal.h - the only things the portable firmware needs from the hardware.
 *
 * The modem driver never touches a register, a clock or the OS. It writes
 * bytes through modem_hal_t and is told the time by its caller, so exactly
 * the same code runs against a fake on a PC and against a real UART on a
 * microcontroller:
 *
 *   host (tests, firmware/host/main.c)   MCU (later)
 *   ----------------------------------   -----------------------------------
 *   write  -> append to a test buffer    write  -> UART TX (blocking or DMA)
 *            or print to stdout
 *   set_power -> record the call         set_power -> drive the PWRKEY/reset
 *                                                     GPIO of the modem
 *   now_ms -> a virtual clock            now_ms -> a SysTick millisecond count
 *
 * Time is a free-running uint32_t millisecond counter. It wraps after about
 * 49.7 days, so code compares elapsed time ((uint32_t)(now - start) >= len),
 * never absolute deadlines (now >= deadline), which is wrap-safe.
 */
#ifndef HAL_H
#define HAL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct modem_hal {
    void *ctx; /* passed back to every callback */

    /* Send bytes to the modem. Must accept the whole buffer: on an MCU this
     * either blocks until the bytes are in the UART FIFO or queues them for
     * DMA. Commands are short (well under 200 bytes). */
    void (*write)(void *ctx, const uint8_t *data, size_t len);

    /* Switch the modem's supply or power key on or off. May be NULL when the
     * board cannot power-cycle the modem; recovery then relies on the probe
     * and re-registration alone. */
    void (*set_power)(void *ctx, bool on);
} modem_hal_t;

#endif /* HAL_H */
