# Storage firmware track: 3-week plan

A focused track for embedded firmware roles on storage products (SSD, HDD, flash controllers), where the job ad typically asks for:

- a degree in electrical, electronics or computer engineering, and 2+ years of embedded systems development,
- firmware and embedded C programming, and clear communication,
- storage interfaces such as **SATA, SAS or PCIe** (an advantage),
- **NAND** flash experience (an advantage).

The first two are already covered by the rest of the trainer. This plan closes the gap on the last two. It assumes about two hours on weekdays and a longer session at the weekend. Every item points at something in the trainer, so progress is tracked there (problems solved, quiz answers, Smart review).

## What the trainer adds for this track

| Part | Where | What |
|---|---|---|
| Study guide and quiz | **NAND flash and FTL** | Pages and blocks, error sources, ECC, bad blocks, FTL mapping, GC, wear levelling, write amplification, TRIM, power loss (12 questions) |
| Study guide and quiz | **Storage interfaces** | SATA and AHCI, SAS and SCSI, PCIe layers and config space, NVMe queues, one read end to end (12 questions) |
| Coding problems | **Storage and NAND** topic | `nand_addr`, `bad_block`, `ecc_hamming`, `wear_level`, `ftl_map`, `sata_fis`, `pcie_cfg`, `nvme_queue` |
| Find the bug | `bug_scsi_read10` | Big-endian CDB decode, range wraparound and the 4 GB offset bug |
| Learning guide | **Storage firmware** area | The facts, opcodes and offsets to know by heart, and the ideas to explain |
| Interview practice | Career story and technical rounds | Why storage, how you would ramp up, one NVMe read end to end, the FTL and write amplification |

The welcome page has a new path, *I am interviewing for storage firmware roles*, that opens the NAND guide. The mock interview test leaves the storage topics out, as it does networking, so it stays a general embedded round; Smart review includes them.

## Week 1: NAND and the FTL

| Day | Study | Solve | Say out loud |
|---|---|---|---|
| 1 | NAND guide: *How NAND is organised* | `nand_addr` | "Program by page, erase by block, no overwrite in place." Why erased reads 0xFF. |
| 2 | NAND guide: *Bad blocks* | `bad_block` | Why scan markers before the first erase; where the table lives across power cycles. |
| 3 | NAND guide: *Why bits go wrong* | `ecc_hamming` | Wear, retention, read disturb, program disturb, and the four responses (ECC, read retry, scrub, retire). |
| 4 | NAND guide: *The flash translation layer* | `wear_level` | Dynamic versus static wear levelling, with the "file written once" example. |
| 5 | NAND guide: *Write amplification, OP and TRIM*; take the NAND quiz | Start `ftl_map` | Define write amplification as a ratio, and two ways to lower it. |
| Weekend | Finish `ftl_map` without hints. Then extend it on your own copy: count write amplification under random versus hot-spot writes, and try cost-benefit victim selection. | | Explain your FTL in two minutes, as in the interview question *tech-ftl*. |

## Week 2: Storage interfaces

| Day | Study | Solve | Say out loud |
|---|---|---|---|
| 1 | Interfaces guide: *Where each one sits* | Redo `endian` and `crc16` as a warm-up | Draw the stack: SATA = link + ATA, SAS = link + SCSI, PCIe = link, NVMe on PCIe. |
| 2 | Interfaces guide: *SATA and AHCI* | `sata_fis` | What PxCI, the command table and the PRDT are; what NCQ buys. |
| 3 | Interfaces guide: *SCSI and SAS* | `bug_scsi_read10` | What the target returns for a read past the end (CHECK CONDITION, ILLEGAL REQUEST). |
| 4 | Interfaces guide: *PCIe essentials* | `pcie_cfg` | The three layers; posted versus non-posted; why BAR sizing works. |
| 5 | Interfaces guide: *NVMe and following one read*; take the interfaces quiz | `nvme_queue` | One 4 KB read end to end in under a minute (*tech-nvme-read*). |
| Weekend | Hands-on with real tools (below). | | |

## Week 3: Tie it to your experience and rehearse

| Day | Do |
|---|---|
| 1 | Learning guide, *Storage firmware* area: cover the *Remember* list and recite it. Re-take both storage quizzes. |
| 2 | Interview practice: *story-storage* and *tech-storage-ramp*. Fill in the [bracketed] specifics in your own notes. |
| 3 | Re-solve the three hardest storage problems from the starter, timed (`ftl_map`, `nvme_queue`, `pcie_cfg`). |
| 4 | Generic embedded round: take the mock interview test, then fix its weak topics. Interrupts, DMA, memory barriers and `volatile` matter a lot in storage drivers. |
| 5 | Full interview practice run, then write two or three questions for the company: which part of the firmware stack the team owns (front end, FTL, back end), what debug and analyser tools they use, how they test power-loss behaviour. |

## Hands-on with real tools

All of these run on a normal Linux PC; none need special hardware.

- `lspci -vvv` and `lspci -x` on your own machine: find an NVMe or SATA controller, read its class code, BARs and capability list, and compare them with `pcie_cfg`.
- `nvme id-ctrl`, `nvme id-ns` and `nvme smart-log` (from nvme-cli), or `smartctl -a` (smartmontools) for a SATA drive: look at data units written, media errors and the percentage used.
- `fio` on a spare file: compare 4 KB random writes with 128 KB sequential writes, and note the difference in IOPS and latency.
- QEMU with an emulated NVMe device (`-device nvme`) lets you watch a real driver initialise a controller without risking your own disk.
- Linux sources to read alongside the guides: `drivers/nvme/host/pci.c` (queue setup, submission and the completion loop), `drivers/ata/libahci.c` (AHCI command issue) and `drivers/mtd/nand/raw/` (raw NAND, bad block handling and ECC). The UBI and UBIFS documentation explains wear levelling and bad block handling on raw NAND clearly.

## Public specifications

Read the overview chapters, not the whole documents: the NVMe Base Specification, the AHCI 1.3.1 specification, an ONFI specification, and a vendor NAND data sheet (the command set, timing and bad block marker sections). SATA, SAS and the SCSI command sets are behind paid standards bodies; use T10 and T13 summaries and the Linux sources instead. Do not copy specification text or figures into this repository.

## Linking it to what you already know

Fill these in with your own true specifics in the interview notes, not here (this repository is public):

- Firmware updates that must survive power loss (A/B updates) map onto FTL power-loss recovery: [your example].
- Flash partitions and boot images on the modules you have worked with: [what you did with them, if anything].
- Certification-style testing against a long specification maps onto protocol compliance testing for SATA, SAS or NVMe: [your example].
- Debugging with logs and traces on a protocol stack (IMS, LTE) maps onto debugging command flows with a protocol analyser: [your hardest-bug story].
