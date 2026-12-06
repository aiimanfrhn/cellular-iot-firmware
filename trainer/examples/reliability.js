/* Worked examples for the reliability and boot study guide; see examples.js for the format. */
export default [
  {
    id: 'reliability-watchdog-health',
    title: 'Kick the watchdog only after every task reports in',
    explain: `Each task sets its bit in <code>alive</code> when it completes a loop, and the supervisor kicks the watchdog only when <b>all</b> bits are set, then clears them. When the sensor task hangs, the kicks stop and the watchdog resets the chip. Kicking from a timer interrupt keeps the watchdog happy even though the application is stuck, so the device never recovers. Record the reset cause at boot so these resets show up in the field.`,
    code: String.raw`#include <stdio.h>

#define WDT_TIMEOUT 3u              /* ticks without a kick before reset */
#define TASK_RADIO  (1u << 0)
#define TASK_SENSOR (1u << 1)
#define ALL_TASKS   (TASK_RADIO | TASK_SENSOR)

static unsigned wdt_counter;        /* the hardware counts this up on its own clock */
static unsigned alive;              /* one bit per task, set when it completes a loop */

static void wdt_kick(void) { wdt_counter = 0; }

/* Returns the tick at which the watchdog fires, or -1 if it never does. */
static int simulate(int kick_from_timer_isr) {
    wdt_counter = 0;
    alive = 0;
    for (int tick = 0; tick < 10; tick++) {
        alive |= TASK_RADIO;                 /* radio keeps running */
        if (tick < 4) alive |= TASK_SENSOR;  /* sensor hangs from tick 4 */

        if (kick_from_timer_isr) {
            wdt_kick();                      /* wrong: the timer runs regardless */
        } else if ((alive & ALL_TASKS) == ALL_TASKS) {
            wdt_kick();                      /* supervisor: everyone reported in */
            alive = 0;
        }
        if (++wdt_counter >= WDT_TIMEOUT) return tick;
    }
    return -1;
}

int main(void) {
    int t = simulate(0);
    printf("supervisor kick: watchdog reset at tick %d, reset cause = WATCHDOG\n", t);
    t = simulate(1);
    if (t < 0) printf("timer ISR kick:  no reset in 10 ticks, device stuck for ever\n");
    return 0;
}
`,
    prints: 'supervisor kick: watchdog reset at tick 5, reset cause = WATCHDOG\ntimer ISR kick:  no reset in 10 ticks, device stuck for ever\n',
  },
  {
    id: 'reliability-assert-record',
    title: 'An assert that records why it reset',
    explain: `A failed assert saves the function, line and expression in RAM that the start-up code <b>does not clear</b> (a <code>.noinit</code> section), guarded by a magic number because that RAM is random at power-on. The device resets into a known state, and on the next boot reports the stored reason once, then clears it. That beats both silently carrying on and hanging for ever, and it makes field failures diagnosable.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

#define CRASH_MAGIC 0xDEADC0DEu

/* On target this sits in a .noinit section, so a reset leaves it alone. */
struct crash_record { uint32_t magic; const char *func; int line; const char *expr; };
static struct crash_record noinit_crash;
static uint32_t bss_counter;     /* ordinary .bss: zeroed on every boot */

static void fault_record(const char *func, int line, const char *expr) {
    noinit_crash = (struct crash_record){ CRASH_MAGIC, func, line, expr };
    printf("  assert failed, record saved, resetting\n");
}

/* Record and "reset" (here: return to the boot loop in main). */
#define FW_ASSERT(c) \
    do { if (!(c)) { fault_record(__func__, __LINE__, #c); return; } } while (0)

static void app(int boot) {
    int temp = (boot == 1) ? 1500 : 250;   /* first boot: a sensor glitch */
    FW_ASSERT(temp < 1000);
    printf("  temperature %d, running normally\n", temp);
}

static void startup(int boot) {
    bss_counter = 0;                       /* .bss is cleared, .noinit is not */
    printf("boot %d\n", boot);
    if (noinit_crash.magic == CRASH_MAGIC) {
        printf("  last reset: assert in %s() line %d: %s\n",
               noinit_crash.func, noinit_crash.line, noinit_crash.expr);
        noinit_crash.magic = 0;            /* report it once */
    }
    app(boot);
}

int main(void) {
    for (int boot = 1; boot <= 2; boot++) startup(boot);
    return 0;
}
`,
    prints: 'boot 1\n  assert failed, record saved, resetting\nboot 2\n  last reset: assert in app() line 22: temp < 1000\n  temperature 250, running normally\n',
  },
  {
    id: 'reliability-flash-config',
    title: 'Power-safe config records in flash',
    explain: `Erased flash reads <code>0xFF</code> and programming can only clear bits, so writing <code>0x0F</code> over <code>0xF0</code> gives <code>0x00</code>, not <code>0x0F</code>: you must erase first. Instead of erasing and rewriting one record (a brown-out mid-way loses everything, and the sector wears out), each save <b>appends</b> a record with a sequence number and a CRC. At boot the newest record with a good CRC wins, so a half-written record is simply ignored.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>

#define SLOTS 4u                    /* records per sector: seq, value, crc */
static uint8_t flash[SLOTS * 3];

static uint8_t crc8(const uint8_t *p, size_t n) {    /* CRC-8, polynomial 0x07 */
    uint8_t c = 0;
    while (n--) {
        c ^= *p++;
        for (int i = 0; i < 8; i++) c = (uint8_t)((c & 0x80u) ? (c << 1) ^ 0x07u : c << 1);
    }
    return c;
}

static void flash_erase(void) { memset(flash, 0xFF, sizeof flash); }  /* all 1s */
static void flash_program(size_t a, uint8_t b) { flash[a] &= b; }     /* 1 -> 0 only */

/* Append a record. bytes < 3 simulates power failing part-way through. */
static void save(unsigned slot, uint8_t seq, uint8_t value, unsigned bytes) {
    uint8_t r[3] = { seq, value, 0 };
    r[2] = crc8(r, 2);
    for (unsigned i = 0; i < bytes; i++) flash_program(slot * 3 + i, r[i]);
}

static void boot(void) {            /* newest valid record wins */
    int best = -1;
    for (unsigned s = 0; s < SLOTS; s++) {
        const uint8_t *r = &flash[s * 3];
        if (r[0] == 0xFF || crc8(r, 2) != r[2]) continue;     /* erased or torn */
        if (best < 0 || r[0] > flash[best * 3]) best = (int)s;
    }
    printf("boot: slot %d, seq %u, value %u\n", best, flash[best * 3], flash[best * 3 + 1]);
}

int main(void) {
    flash_erase();
    flash_program(0, 0xF0);
    flash_program(0, 0x0F);
    printf("0x0F programmed over 0xF0 without erase: 0x%02X\n", flash[0]);

    flash_erase();
    save(0, 1, 20, 3);
    save(1, 2, 25, 3);
    boot();
    save(2, 3, 30, 2);              /* brown-out: CRC byte never written */
    printf("torn record: %02X %02X %02X\n", flash[6], flash[7], flash[8]);
    boot();
    save(3, 4, 35, 3);
    boot();
    return 0;
}
`,
    prints: '0x0F programmed over 0xF0 without erase: 0x00\nboot: slot 1, seq 2, value 25\ntorn record: 03 1E FF\nboot: slot 1, seq 2, value 25\nboot: slot 3, seq 4, value 35\n',
  },
  {
    id: 'reliability-ab-slots',
    title: 'A/B slot selection with CRC, version and rollback',
    explain: `The bootloader boots the highest version whose <b>CRC</b> is good and which is either confirmed or not yet tried. A half-downloaded image fails its CRC, so the old slot keeps running; a new image gets exactly one trial boot, and if it never confirms itself the bootloader rolls back. Remember that a CRC only catches accidents: rejecting a deliberately modified image needs a signature check (secure boot).`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <inttypes.h>

struct slot { char name; uint32_t version; uint8_t image[8]; uint16_t crc; int confirmed, tried; };
static struct slot slots[2] = { { .name = 'A' }, { .name = 'B' } };

static uint16_t crc16(const uint8_t *p, size_t n) {       /* CRC-16/CCITT */
    uint16_t c = 0xFFFF;
    while (n--) {
        c ^= (uint16_t)(*p++ << 8);
        for (int i = 0; i < 8; i++) c = (uint16_t)((c & 0x8000u) ? (c << 1) ^ 0x1021u : c << 1);
    }
    return c;
}

static void install(struct slot *s, uint32_t version, int confirmed) {
    s->version = version;
    memset(s->image, (int)version, sizeof s->image);
    s->crc = crc16(s->image, sizeof s->image);
    s->confirmed = confirmed;
    s->tried = 0;
}

static int usable(const struct slot *s) {
    if (crc16(s->image, sizeof s->image) != s->crc) return 0;  /* corrupt or partial */
    return s->confirmed || !s->tried;     /* a trial that never confirmed is dead */
}

static void bootloader(const char *event) {
    struct slot *pick = NULL;
    for (int i = 0; i < 2; i++)
        if (usable(&slots[i]) && (!pick || slots[i].version > pick->version))
            pick = &slots[i];
    if (!pick) { printf("%-28s -> no valid image\n", event); return; }
    if (!pick->confirmed) pick->tried = 1;     /* one trial boot only */
    printf("%-28s -> boot %c v%" PRIu32 "%s\n", event, pick->name, pick->version,
           pick->confirmed ? "" : " (trial)");
}

int main(void) {
    install(&slots[0], 3, 1);
    install(&slots[1], 4, 0);
    slots[1].image[5] ^= 0x01;                   /* download cut short */
    bootloader("B half-written");
    install(&slots[1], 4, 0);                    /* download completed */
    bootloader("B complete");
    bootloader("B crashed before confirming");   /* rollback */
    install(&slots[1], 5, 0);
    bootloader("B v5 installed");
    slots[1].confirmed = 1;                      /* app ran its self-test */
    bootloader("B confirmed itself");
    return 0;
}
`,
    prints: 'B half-written               -> boot A v3\nB complete                   -> boot B v4 (trial)\nB crashed before confirming  -> boot A v3\nB v5 installed               -> boot B v5 (trial)\nB confirmed itself           -> boot B v5\n',
  },
];
