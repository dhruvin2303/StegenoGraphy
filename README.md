# StegLab — Image & Text Steganography

A zero-backend, privacy-first **Image & Text Steganography** studio that runs 100% in the browser — paired with a compatible **Python CLI** (`stego_cli.py`) sharing the exact same `STG1` binary LSB format for image steganography.

Nothing is ever uploaded to a server; all encoding, decoding, bit-plane inspection, and `AES-256-GCM` encryption happen locally on your device.

---

## Features

### Image Steganography (`STG1` — LSB)
- **Hide Text or Files** inside PNG, JPEG, or WebP cover images (always exported as lossless **PNG** so compression never corrupts hidden bits).
- **Selectable LSB Bit Depth**:
  - `1-bit` — Maximum stealth (highest PSNR, `±1` max channel change)
  - `2-bit` — Balanced capacity & imperceptibility
  - `4-bit` — Maximum storage capacity
- **Transparency Safety**: Automatically flattens transparent pixels (`alpha < 255`) onto a solid white background so browser alpha premultiplication cannot alter hidden LSB bits.
- **Optional Password Encryption**: `AES-256-GCM` with `PBKDF2-SHA256` (`100,000` iterations, random 16-byte salt and 12-byte IV) via the Web Crypto API.
- **Live Quality Metrics**: Computes **PSNR (dB)**, **MSE**, **Pixels Modified**, **Payload Stored**, and a live **Capacity Used** bar.
- **One-Click Workflows**: Generate a sample cover image, preview side-by-side original vs. stego images, jump straight to **Test in Decode** or **Inspect Bits**, copy extracted text, or download extracted files.
- **Bit-Plane & Diff Heatmap Inspector**:
  - Scrub individual bit planes from **Bit 0 (LSB)** to **Bit 7 (MSB)**
  - Filter by color channel (`RGB`, `R`, `G`, `B`)
  - View an amplified pixel difference heatmap (`1×`–`128×`) comparing the original cover image and the stego output

### Text Steganography (`TSG1` / `ESG2` / `ESG1`)
- **Emoji Mode**: Generates a fresh single line of **20–30 strictly unique emojis** (random length) on every encode and embeds the `TSG1` zero-width payload invisibly inside it (supports arbitrary message lengths and optional encryption).
- **Invisible / Random Words Mode**: Generates a fresh, natural-sounding **15-word sentence** on every encode and hides the `TSG1` zero-width payload inside it.
- **Auto-Detect Decoding**: Paste any encoded emoji line or word message — StegLab automatically detects and decodes:
  - `ESG2` (256-emoji salted & whitened format)
  - `ESG1` (legacy 16-emoji nibble format)
  - `TSG1` (zero-width Unicode format)
- **Reveal Dots Visualizer**: Inspect where invisible zero-width characters sit inside encoded text.
- **Optional Password Encryption**: Uses the same `AES-256-GCM` + `PBKDF2-SHA256` (`100,000` iterations) protection as image mode.
- **Reliable Clipboard Support**: Works across HTTPS, `localhost`, and `file://` URLs with automatic fallback.

### Interface & UX
- **Frosted-Glass Dark Theme** (`styles.css`) with an animated particle & binary-spark canvas background (`bg_fx.js`).
- **Smooth Navigation**: Primary `Image` / `Text` mode switcher, plus a sliding pill indicator and directional cross-slide transitions across `Encode ↔ Decode ↔ Inspector`.
- **Accessibility**: Semantic ARIA roles/labels, keyboard-accessible dropzones, and full `prefers-reduced-motion: reduce` support across animations and background effects.
- **Built-in Reference**: Expandable "About Steganography" section summarizing both Image LSB and Text Zero-Width techniques.

### Cross-Compatible Python CLI (`stego_cli.py`)
- Uses `Pillow` + Python standard library to **encode**, **decode**, **inspect (`info`)**, and compare **PSNR/MSE (`psnr`)** on `STG1` images produced by either the CLI or the Web App.

---

## Quick Start (Web App)

Serve the project directory locally so Web Crypto (`crypto.subtle`) is available across all browsers:

```bash
python3 -m http.server 2323
```

Then open [http://localhost:2323](http://localhost:2323) in your browser.

> You can also open `index.html` directly, though serving over `localhost` or HTTPS ensures Web Crypto encryption works reliably in every browser.

---

## Python CLI Usage

### Installation

```bash
pip install pillow
```

*(A full local environment export is listed in `requirements.txt`, which includes `emoji`, `numpy`, `opencv-python`, and `pillow`. `stego_cli.py` itself only requires `Pillow` plus the Python standard library.)*

### Commands

```bash
# Hide a secret UTF-8 message (1-bit LSB, default)
python3 stego_cli.py encode cover.png stego.png --text "Meet at 18:00" --bits 1

# Hide a file (2-bit LSB)
python3 stego_cli.py encode cover.png stego.png --file secret.txt --bits 2

# Hide a file with maximum capacity (4-bit LSB)
python3 stego_cli.py encode cover.png stego.png --file archive.zip --bits 4

# Inspect STG1 header metadata (version, flags, bit depth, payload size)
python3 stego_cli.py info stego.png

# Extract hidden text to stdout
python3 stego_cli.py decode stego.png

# Extract hidden file into a target directory
python3 stego_cli.py decode stego.png --out-dir ./extracted

# Measure PSNR, MSE, and modified pixel ratio between cover and stego images
python3 stego_cli.py psnr cover.png stego.png
```

| Subcommand | Arguments | Description |
| --- | --- | --- |
| `encode` | `cover output [--text STR \| --file PATH] [--bits {1,2,4}]` | Embeds text or file bytes into `cover` and saves lossless PNG to `output`. |
| `decode` | `image [--out-dir DIR]` | Extracts hidden text to stdout or writes a hidden file into `DIR`. |
| `info` | `image` | Prints `STG1` header fields (encryption flag, payload type, LSB depth, length). |
| `psnr` | `original stego` | Computes PSNR (dB), MSE, and modified pixel count/percentage. |

> **Note:** Password-encrypted (`AES-256-GCM`) images created in the Web App are detected by `stego_cli.py info`, and should be decrypted in the Web App.

---

## Binary & Encoding Formats

### 1. Image Format — `STG1` (LSB)

| Location | Field | Details |
| --- | --- | --- |
| Pixels `0..26` (RGB channels `0..79`, padded to `81`) | 10-byte Header | Always encoded at `1 LSB/channel`: `"STG1"` magic (4 B), version `0x01` (1 B), flags (1 B), `payloadLength` `uint32be` (4 B) |
| Pixel `27+` (RGB channels `81+`) | Payload Bytes | Encoded at `1`, `2`, or `4 LSB/channel`, MSB-first; alpha preserved at `255` |

**Header `flags` byte:**
- `0x01` — Encrypted payload: `[salt: 16 B][iv: 12 B][AES-256-GCM ciphertext + 16 B tag]` (`+44 B` overhead)
- `0x02` — File payload: `[nameLen: uint16be][UTF-8 filename][raw file bytes]`
- `0x0C` — LSB depth code: `0` = `1-bit`, `1` = `2-bit`, `2` = `4-bit`

**Usable capacity formula:**
```text
capacity_bytes = floor((width * height * 3 - 81) * lsb_depth / 8)
```

### 2. Text Format — `TSG1` (Zero-Width Unicode)

Used by both **Invisible / Random Words** mode (15-word sentence) and **Emoji** mode (20–30 random unique emojis).

**Zero-width alphabet (`2 bits` per invisible character):**
- `00` → `U+200B` (Zero Width Space)
- `01` → `U+200C` (Zero Width Non-Joiner)
- `10` → `U+200D` (Zero Width Joiner)
- `11` → `U+2060` (Word Joiner)

**Packet layout:**
| Offset | Field | Details |
| --- | --- | --- |
| `[0..3]` | Magic | `"TSG1"` (ASCII) |
| `[4]` | Version | `0x01` |
| `[5]` | Flags | `0x01` = `AES-256-GCM` encrypted |
| `[6..9]` | Length | `uint32be` payload length in bytes |
| `[10..]` | Payload | UTF-8 text bytes, or `[salt: 16 B][iv: 12 B][ciphertext + 16 B tag]` |

### 3. Legacy / Auto-Detected Emoji Formats (Decode)
- **`ESG2`** (`version 0x02`, 8-byte header): Salted, whitened stream over a 256-emoji single-code-point alphabet (`[salt: 1 B]` followed by masked bytes: `byte ^ ((salt * 131 + i * 73 + 0x5A) & 0xFF)`).
- **`ESG1`** (`version 0x01`, 10-byte header): 16-emoji palette storing 4 bits (one hex nibble) per emoji.

### 4. Encryption Parameters (Web Crypto API)
- **KDF**: `PBKDF2` with `SHA-256`, `100,000` iterations, random `16-byte` salt
- **Cipher**: `AES-256-GCM` with random `12-byte` IV and `16-byte` authentication tag
- **Total overhead**: `44 bytes` per encrypted payload

---

## Deployment (Vercel)

The repository is ready to deploy as a static site via Vercel (`vercel.json` + `.vercelignore`):
- `outputDirectory: "."`, `framework: null`, `cleanUrls: true`
- Security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`
- Static caching: `Cache-Control: public, max-age=3600` for `.css`, `.js`, and `.svg`
- `.vercelignore` excludes non-web files (`stego_cli.py`, `requirements.txt`, `README.md`, `steglab/`, `__pycache__/`)

---

## Project Structure

```text
SteganoGraphy/
├── index.html          # Main Web App layout (Image Encode/Decode/Inspector, Text mode, About section)
├── styles.css          # Frosted-glass dark UI, responsive grids, sliding tab indicator & cross-slide animations
├── stego.js            # Core STG1 image LSB engine, Web Crypto AES-256-GCM, PSNR/MSE, bit-plane & diff helpers
├── text_stego.js       # TSG1 / ESG2 / ESG1 text steganography engine, 20–30 emoji & 15-word cover generators
├── app.js              # UI controller, drag-and-drop, clipboard helpers, sample generator, smooth tab transitions
├── bg_fx.js            # Animated canvas background (micro-particles, binary sparks, connection lines)
├── logo.svg            # StegLab brand icon & favicon
├── stego_cli.py        # Compatible Python CLI tool for STG1 image steganography
├── requirements.txt    # Python package dependencies
├── vercel.json         # Vercel static hosting & HTTP header configuration
├── .vercelignore       # Excludes CLI/dev files from Vercel deployments
└── README.md           # Project documentation
```

---

## Important Caveats

- **Avoid lossy re-compression on stego images**: Platforms that re-encode uploads as JPEG/WebP (many chat apps & social networks) will destroy hidden LSB bits. Always share the original **PNG** file (or send it as a file/document).
- **Avoid platforms that strip invisible Unicode**: Some apps or editors strip zero-width characters (`U+200B`–`U+200D`, `U+2060`), which will remove hidden `TSG1` text payloads.
- **Keep passwords safe**: Encrypted payloads use authenticated `AES-256-GCM`; lost passwords cannot be recovered.
