# StegLab — Image Steganography Studio

A zero-dependency **Image Steganography** project with both an interactive **Web App** (Canvas API + Web Crypto AES-256-GCM) and a compatible **Python CLI** sharing the exact same `STG1` LSB binary format.

## Features

- **Hide Text or Files** inside PNG, JPEG, or WebP cover images (always exported as lossless **PNG** so hidden bits remain intact).
- **Selectable LSB Bit Depth**: `1-bit` (maximum stealth, ~51 dB PSNR), `2-bit` (balanced), or `4-bit` (maximum capacity).
- **Optional AES-256-GCM Encryption** in the Web App using `PBKDF2-SHA256` (100,000 iterations, random salt + IV).
- **Quality Metrics**: Live **PSNR (dB)**, **MSE**, modified pixel count, and capacity usage bar.
- **Bit-Plane & Diff Heatmap Inspector**: Visualize individual RGB bit planes (`0` LSB to `7` MSB) and amplified pixel differences between original and stego images.
- **One-Click Sample Image**: Generate a test cover image directly in the UI.
- **Cross-Compatible Python CLI** (`stego_cli.py`): Encode, decode, inspect headers, and compute PSNR/MSE using Pillow + Python stdlib.

## Quick Start (Web App)

Serve the directory locally (recommended so Web Crypto works in all browsers):

```bash
python3 -m http.server 2323
```

Then open `http://localhost:2323` in your browser. (You can also open `index.html` directly, though `localhost` ensures `crypto.subtle` is enabled across all browsers.)

## Python CLI Usage

Requires `Pillow` (no other third-party packages).

```bash
# Hide a secret message (1-bit LSB)
python3 stego_cli.py encode cover.png stego.png --text "Meet at 18:00" --bits 1

# Hide a file (2-bit LSB)
python3 stego_cli.py encode cover.png stego.png --file secret.txt --bits 2

# Inspect STG1 header metadata
python3 stego_cli.py info stego.png

# Extract hidden text or file
python3 stego_cli.py decode stego.png
python3 stego_cli.py decode stego.png --out-dir ./extracted

# Measure imperceptibility between original and stego images
python3 stego_cli.py psnr cover.png stego.png
```

> **Note:** Password-encrypted (`AES-256-GCM`) images created in the Web App are detected by `stego_cli.py info`, and should be decrypted in the Web App.

## `STG1` Binary Format

| Offset | Field | Encoding |
| --- | --- | --- |
| Pixels `0..26` (RGB ch `0..79`) | 10-byte Header | `1 LSB/channel`: `"STG1"` magic (4 B), version `0x01` (1 B), flags (1 B), `payloadLength` uint32 BE (4 B) |
| Pixel `27+` (RGB ch `81+`) | Payload Bytes | `1`, `2`, or `4 LSB/channel` MSB-first |

**Flags byte:**
- `0x01` — Encrypted payload (`[salt: 16B][iv: 12B][AES-256-GCM ciphertext + 16B tag]`)
- `0x02` — File payload (`[nameLen: uint16 BE][UTF-8 filename][raw file bytes]`)
- `0x0C` — LSB depth code (`0` = 1-bit, `1` = 2-bit, `2` = 4-bit)

## Project Structure

- `index.html` — Web App layout (Encode, Decode, Bit-Plane Inspector)
- `styles.css` — Responsive dark theme styling
- `stego.js` — Core `STG1` LSB engine, Web Crypto encryption, metrics, diff & bit-plane helpers
- `app.js` — UI interaction, drag-and-drop, sample image generator
- `stego_cli.py` — Compatible Python CLI tool
