/* Worked examples for the storage_if study guide; see examples.js for the format. */
export default [
  {
    id: 'storage-if-sata-fis',
    title: 'Building a SATA Register H2D FIS',
    explain: `A command travels as a 20-byte Register Host-to-Device FIS (type <code>0x27</code>, C bit set). The 48-bit LBA is split into six bytes that are <b>not contiguous</b>: bytes 4–6 hold LBA 0–23 and bytes 8–10 hold LBA 24–47, with the device register (bit 6 = LBA mode) in between. The device answers with a D2H FIS (<code>0x34</code>) whose status bits you should know by heart; in AHCI, software issues the command by setting a free slot's bit in <code>PxCI</code>.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <string.h>

static void build_read_dma_ext(uint8_t fis[20], uint64_t lba, uint16_t count)
{
    memset(fis, 0, 20);
    fis[0] = 0x27;                       /* Register H2D */
    fis[1] = 0x80;                       /* C = 1: this FIS carries a command */
    fis[2] = 0x25;                       /* READ DMA EXT (48-bit LBA) */
    fis[4] = (uint8_t)lba;               /* LBA 7:0 */
    fis[5] = (uint8_t)(lba >> 8);
    fis[6] = (uint8_t)(lba >> 16);
    fis[7] = 0x40;                       /* device: LBA mode */
    fis[8] = (uint8_t)(lba >> 24);
    fis[9] = (uint8_t)(lba >> 32);
    fis[10] = (uint8_t)(lba >> 40);      /* LBA 47:40 */
    fis[12] = (uint8_t)count;            /* sector count 7:0 */
    fis[13] = (uint8_t)(count >> 8);
}

int main(void)
{
    uint8_t fis[20];
    build_read_dma_ext(fis, 0x000012345678u, 8);
    printf("H2D:");
    for (int i = 0; i < 20; i++) printf(" %02X", (unsigned)fis[i]);
    printf("\n");

    /* A D2H FIS (0x34) from the drive: byte 2 status, byte 3 error. */
    const uint8_t d2h[4] = { 0x34, 0x00, 0x51, 0x40 };
    static const struct { uint8_t bit; const char *name; } st[] = {
        { 0x80, "BSY" }, { 0x40, "DRDY" }, { 0x20, "DF" },
        { 0x08, "DRQ" }, { 0x01, "ERR" } };
    printf("status 0x%02X:", (unsigned)d2h[2]);
    for (int i = 0; i < 5; i++)
        if (d2h[2] & st[i].bit) printf(" %s", st[i].name);
    printf(", error 0x%02X%s\n", (unsigned)d2h[3], d2h[3] & 0x40 ? " (UNC)" : "");

    /* AHCI: a slot is free if its bit is clear in both PxCI and PxSACT. */
    uint32_t pxci = 0x0B, pxsact = 0x04, busy = pxci | pxsact;
    unsigned slot = 0;
    while (slot < 32 && (busy >> slot & 1u)) slot++;
    pxci |= 1u << slot;                  /* issue: HBA clears it on completion */
    printf("slot %u, PxCI now 0x%02X\n", slot, (unsigned)pxci);
    return 0;
}
`,
    prints: 'H2D: 27 80 25 00 78 56 34 40 12 00 00 00 08 00 00 00 00 00 00 00\nstatus 0x51: DRDY ERR, error 0x40 (UNC)\nslot 4, PxCI now 0x1B\n',
  },
  {
    id: 'storage-if-scsi-cdb',
    title: 'Decoding a SCSI READ(10) CDB and sense data',
    explain: `SCSI fields are <b>big-endian</b>: READ(10) has its 32-bit LBA in bytes 2–5 and its 16-bit transfer length in bytes 7–8, so they are assembled byte by byte from the most significant end. When a command fails, the target returns sense data; in fixed format the sense key is the low nibble of byte 2 and the ASC/ASCQ pair in bytes 12–13 says exactly what went wrong (here 11h/00h, unrecovered read error).`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

static uint32_t get_be32(const uint8_t *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | p[3];
}

static void put_be32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)(v >> 24); p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8);  p[3] = (uint8_t)v;
}

int main(void)
{
    uint8_t cdb[10] = { 0x28 };           /* READ(10); other bytes zero */
    put_be32(cdb + 2, 0x00012345u);       /* LBA */
    cdb[7] = 0x00; cdb[8] = 0x10;         /* transfer length: 16 blocks */

    printf("CDB:");
    for (int i = 0; i < 10; i++) printf(" %02X", (unsigned)cdb[i]);
    printf("\n");

    /* Target side: decode it again. */
    uint32_t lba = get_be32(cdb + 2);
    unsigned blocks = (unsigned)(cdb[7] << 8 | cdb[8]);
    printf("op 0x%02X lba %u blocks %u bytes %u\n", (unsigned)cdb[0],
           (unsigned)lba, blocks, blocks * 512u);

    /* Fixed-format sense data returned with CHECK CONDITION. */
    uint8_t sense[18] = { 0x70, 0, 0x03, [7] = 10, [12] = 0x11, [13] = 0x00 };
    static const char *const keys[] = { "NO SENSE", "RECOVERED ERROR",
        "NOT READY", "MEDIUM ERROR", "HARDWARE ERROR", "ILLEGAL REQUEST",
        "UNIT ATTENTION" };
    unsigned key = sense[2] & 0x0Fu;
    printf("sense key %u (%s), ASC 0x%02X ASCQ 0x%02X\n", key,
           key < 7 ? keys[key] : "other", (unsigned)sense[12], (unsigned)sense[13]);
    return 0;
}
`,
    prints: 'CDB: 28 00 00 01 23 45 00 00 10 00\nop 0x28 lba 74565 blocks 16 bytes 8192\nsense key 3 (MEDIUM ERROR), ASC 0x11 ASCQ 0x00\n',
  },
  {
    id: 'storage-if-pcie-bar',
    title: 'Sizing PCIe BARs in a simulated config space',
    explain: `A BAR's low bits are hard-wired: only address bits above its size are writable. So writing all ones, reading back, masking the flag bits (4 for memory, 2 for I/O), inverting and adding one gives the size; restore the original value afterwards (and disable decoding in the command register while you do it). A <b>64-bit BAR</b> (type bits 2:1 = 10b) uses the next BAR as its upper half, so it must be sized as a pair, which is the only way to see the 8 GiB here.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>
#include <inttypes.h>

/* Simulated device: which bits of each BAR are writable, and fixed flags.
   BAR0/1: 64-bit memory, 16 KiB. BAR2/3: 64-bit prefetchable, 8 GiB.
   BAR4: I/O, 256 bytes. BAR5: not implemented. */
static const uint32_t wmask[6] = { 0xFFFFC000u, 0xFFFFFFFFu, 0x00000000u,
                                   0xFFFFFFFEu, 0xFFFFFF00u, 0 };
static const uint32_t flags[6] = { 0x4, 0, 0xC, 0, 0x1, 0 };
static uint32_t bar[6];

static void cfg_write(int i, uint32_t v) { bar[i] = (v & wmask[i]) | flags[i]; }
static uint32_t cfg_read(int i) { return bar[i]; }

static uint32_t probe(int i)
{
    uint32_t orig = cfg_read(i);
    cfg_write(i, 0xFFFFFFFFu);
    uint32_t v = cfg_read(i);
    cfg_write(i, orig);                  /* put the original address back */
    return v;
}

int main(void)
{
    for (int i = 0; i < 6; i++) {
        uint32_t lo = probe(i);
        if (lo == 0) { printf("BAR%d unused\n", i); continue; }
        if (lo & 1u) {                   /* I/O: 2 flag bits */
            printf("BAR%d I/O %" PRIu32 " bytes\n", i, ~(lo & ~3u) + 1u);
        } else if ((lo >> 1 & 3u) == 2u) {  /* 64-bit: pair with next BAR */
            uint64_t v = (uint64_t)probe(i + 1) << 32 | (lo & ~0xFu);
            printf("BAR%d 64-bit mem%s %" PRIu64 " bytes\n", i,
                   lo & 8u ? " pref" : "", ~v + 1u);
            i++;
        } else {
            printf("BAR%d 32-bit mem %" PRIu32 " bytes\n", i, ~(lo & ~0xFu) + 1u);
        }
    }
    return 0;
}
`,
    prints: 'BAR0 64-bit mem 16384 bytes\nBAR2 64-bit mem pref 8589934592 bytes\nBAR4 I/O 256 bytes\nBAR5 unused\n',
  },
  {
    id: 'storage-if-nvme-queues',
    title: 'NVMe queue pair with phase tag and doorbells',
    explain: `The host writes entries at the SQ tail and rings the tail doorbell; one slot is always left empty so that <code>head == tail</code> means empty and <code>tail + 1 == head</code> means full. The controller posts completions with a <b>phase tag</b> that flips every lap of the CQ, so the host recognises new entries without any head pointer from the device: it consumes while the phase matches, then writes the CQ head doorbell. Watch the second round wrap both rings and the expected phase flip to 0.`,
    code: String.raw`#include <stdio.h>
#include <stdint.h>

#define DEPTH 4
struct sqe { uint8_t opcode; uint16_t cid; uint32_t slba; };   /* real: 64 B */
struct cqe { uint16_t cid; uint16_t sq_head; uint8_t phase; }; /* real: 16 B */

static struct sqe sq[DEPTH];
static struct cqe cq[DEPTH];                 /* zeroed: phase 0 = "old" */
static unsigned sq_tail, sq_head, cq_head, cq_tail, sq_db;
static uint8_t host_phase = 1, ctrl_phase = 1;
static uint16_t next_cid = 1;

static int submit(uint32_t lba)
{
    if ((sq_tail + 1) % DEPTH == sq_head) return -1;           /* full */
    sq[sq_tail] = (struct sqe){ 0x02, next_cid++, lba };       /* Read */
    sq_tail = (sq_tail + 1) % DEPTH;
    return 0;
}

static void controller(void)                 /* fetch up to the doorbell */
{
    while (sq_head != sq_db) {
        struct sqe e = sq[sq_head];
        sq_head = (sq_head + 1) % DEPTH;
        cq[cq_tail] = (struct cqe){ e.cid, (uint16_t)sq_head, ctrl_phase };
        printf("  ctrl: cid %u -> CQ[%u] phase %u\n", (unsigned)e.cid, cq_tail,
               (unsigned)ctrl_phase);
        if (++cq_tail == DEPTH) { cq_tail = 0; ctrl_phase ^= 1; }
    }
}

static void reap(void)
{
    while (cq[cq_head].phase == host_phase) {
        printf("  host: CQ[%u] cid %u done\n", cq_head, (unsigned)cq[cq_head].cid);
        if (++cq_head == DEPTH) { cq_head = 0; host_phase ^= 1; }
    }
    printf("  CQ head doorbell <- %u, expect phase %u\n", cq_head, (unsigned)host_phase);
}

int main(void)
{
    for (int round = 1; round <= 2; round++) {
        printf("round %d\n", round);
        for (uint32_t lba = 0; lba < 4; lba++)
            if (submit(lba * 8) != 0) printf("  SQ full\n");
        sq_db = sq_tail;                     /* MMIO write: SQ tail doorbell */
        printf("  SQ tail doorbell <- %u\n", sq_db);
        controller();
        reap();
    }
    return 0;
}
`,
    prints: 'round 1\n  SQ full\n  SQ tail doorbell <- 3\n  ctrl: cid 1 -> CQ[0] phase 1\n  ctrl: cid 2 -> CQ[1] phase 1\n  ctrl: cid 3 -> CQ[2] phase 1\n  host: CQ[0] cid 1 done\n  host: CQ[1] cid 2 done\n  host: CQ[2] cid 3 done\n  CQ head doorbell <- 3, expect phase 1\nround 2\n  SQ full\n  SQ tail doorbell <- 2\n  ctrl: cid 4 -> CQ[3] phase 1\n  ctrl: cid 5 -> CQ[0] phase 0\n  ctrl: cid 6 -> CQ[1] phase 0\n  host: CQ[3] cid 4 done\n  host: CQ[0] cid 5 done\n  host: CQ[1] cid 6 done\n  CQ head doorbell <- 2, expect phase 0\n',
  },
];
