#!/usr/bin/env python3
"""
StegLab CLI — Image Steganography Tool (STG1 LSB format)

Compatible with the StegLab Web App (`index.html` / `stego.js`) for
unencrypted text and file payloads. Uses Pillow + Python standard library.

Examples:
  python3 stego_cli.py encode cover.png stego.png --text "Top secret" --bits 1
  python3 stego_cli.py encode cover.png stego.png --file notes.txt --bits 2
  python3 stego_cli.py decode stego.png
  python3 stego_cli.py decode stego.png --out-dir ./extracted
  python3 stego_cli.py info stego.png
  python3 stego_cli.py psnr cover.png stego.png
"""

from __future__ import annotations

import argparse
import math
import os
import struct
import sys
from pathlib import Path
from typing import Tuple
from PIL import Image

MAGIC = b"STG1"
VERSION = 0x01
HEADER_BYTES = 10
HEADER_CHANNELS = 81  # 27 RGB pixels at 1 LSB/channel

FLAG_ENCRYPTED = 0x01
FLAG_FILE = 0x02
FLAG_DEPTH_MASK = 0x0C

DEPTH_TO_CODE = {1: 0, 2: 1, 4: 2}
CODE_TO_DEPTH = {0: 1, 1: 2, 2: 4}


def load_rgb_bytes(image_path: str) -> Tuple[int, int, bytearray]:
    """Load an image as opaque RGB (flattening transparency onto white)."""
    with Image.open(image_path) as img:
        if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            rgba = img.convert("RGBA")
            bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            rgb = Image.alpha_composite(bg, rgba).convert("RGB")
        else:
            rgb = img.convert("RGB")
        return rgb.width, rgb.height, bytearray(rgb.tobytes())


def save_rgb_png(width: int, height: int, rgb_bytes: bytes, output_path: str) -> None:
    """Save raw RGB bytes as a lossless PNG."""
    img = Image.frombytes("RGB", (width, height), bytes(rgb_bytes))
    img.save(output_path, format="PNG")


def capacity_bytes(width: int, height: int, bits: int) -> int:
    usable_channels = max(0, width * height * 3 - HEADER_CHANNELS)
    return (usable_channels * bits) // 8


def build_header(is_encrypted: bool, is_file: bool, bits: int, payload_len: int) -> bytes:
    flags = DEPTH_TO_CODE[bits] << 2
    if is_encrypted:
        flags |= FLAG_ENCRYPTED
    if is_file:
        flags |= FLAG_FILE
    return struct.pack(">4sBBI", MAGIC, VERSION, flags, payload_len)


def parse_header(raw: bytes):
    if len(raw) < HEADER_BYTES or raw[:4] != MAGIC:
        return None
    magic, version, flags, payload_len = struct.unpack(">4sBBI", raw[:HEADER_BYTES])
    if version != VERSION:
        raise ValueError(f"Unsupported STG1 version: {version}")
    depth_code = (flags & FLAG_DEPTH_MASK) >> 2
    if depth_code not in CODE_TO_DEPTH:
        raise ValueError(f"Invalid LSB depth code: {depth_code}")
    return {
        "version": version,
        "is_encrypted": bool(flags & FLAG_ENCRYPTED),
        "is_file": bool(flags & FLAG_FILE),
        "bits": CODE_TO_DEPTH[depth_code],
        "payload_length": payload_len,
    }


def write_bytes_to_channels(buf: bytearray, data: bytes, start_ch: int, bits: int) -> int:
    mask = (1 << bits) - 1
    clear_mask = 0xFF ^ mask
    ch = start_ch
    bit_buf = 0
    bits_in_buf = 0

    for byte in data:
        bit_buf = (bit_buf << 8) | byte
        bits_in_buf += 8
        while bits_in_buf >= bits:
            bits_in_buf -= bits
            chunk = (bit_buf >> bits_in_buf) & mask
            buf[ch] = (buf[ch] & clear_mask) | chunk
            ch += 1
        bit_buf &= (1 << bits_in_buf) - 1

    if bits_in_buf > 0:
        chunk = (bit_buf << (bits - bits_in_buf)) & mask
        buf[ch] = (buf[ch] & clear_mask) | chunk
        ch += 1

    return ch


def read_bytes_from_channels(buf: bytes, count: int, start_ch: int, bits: int) -> bytes:
    mask = (1 << bits) - 1
    out = bytearray()
    ch = start_ch
    bit_buf = 0
    bits_in_buf = 0

    while len(out) < count:
        if ch >= len(buf):
            raise ValueError("Image ended unexpectedly while reading hidden data.")
        bit_buf = (bit_buf << bits) | (buf[ch] & mask)
        bits_in_buf += bits
        ch += 1
        while bits_in_buf >= 8 and len(out) < count:
            bits_in_buf -= 8
            out.append((bit_buf >> bits_in_buf) & 0xFF)
        bit_buf &= (1 << bits_in_buf) - 1

    return bytes(out)


def compute_psnr(orig: bytes, stego: bytes) -> Tuple[float, float, int]:
    if len(orig) != len(stego):
        raise ValueError("Image dimensions or channel counts do not match.")
    sq_err = 0
    changed_pixels = 0
    for i in range(0, len(orig), 3):
        d0 = orig[i] - stego[i]
        d1 = orig[i + 1] - stego[i + 1]
        d2 = orig[i + 2] - stego[i + 2]
        if d0 or d1 or d2:
            changed_pixels += 1
            sq_err += d0 * d0 + d1 * d1 + d2 * d2
    mse = sq_err / len(orig)
    psnr = math.inf if mse == 0 else 10.0 * math.log10((255.0 * 255.0) / mse)
    return psnr, mse, changed_pixels


def cmd_encode(args: argparse.Namespace) -> None:
    if (args.text is None) == (args.file is None):
        sys.exit("Error: provide exactly one of --text or --file.")

    w, h, rgb = load_rgb_bytes(args.cover)
    orig = bytes(rgb)

    if args.file:
        path = Path(args.file)
        name_bytes = path.name.encode("utf-8")
        if len(name_bytes) > 65535:
            sys.exit("Error: filename exceeds 65535 UTF-8 bytes.")
        payload = struct.pack(">H", len(name_bytes)) + name_bytes + path.read_bytes()
        is_file = True
    else:
        payload = args.text.encode("utf-8")
        if not payload:
            sys.exit("Error: secret text cannot be empty.")
        is_file = False

    cap = capacity_bytes(w, h, args.bits)
    if len(payload) > cap:
        sys.exit(
            f"Error: payload ({len(payload)} B) exceeds image capacity ({cap} B) at {args.bits}-bit LSB."
        )

    header = build_header(False, is_file, args.bits, len(payload))
    write_bytes_to_channels(rgb, header, 0, 1)
    write_bytes_to_channels(rgb, payload, HEADER_CHANNELS, args.bits)

    save_rgb_png(w, h, rgb, args.output)
    psnr, mse, changed = compute_psnr(orig, bytes(rgb))
    psnr_str = "inf dB" if math.isinf(psnr) else f"{psnr:.2f} dB"
    print(f"Encoded {len(payload)} B into {args.output} ({w}x{h}, {args.bits}-bit LSB)")
    print(f"PSNR: {psnr_str} | MSE: {mse:.4f} | Changed pixels: {changed:,} / {w * h:,}")


def cmd_info(args: argparse.Namespace) -> None:
    w, h, rgb = load_rgb_bytes(args.image)
    raw_header = read_bytes_from_channels(rgb, HEADER_BYTES, 0, 1)
    header = parse_header(raw_header)
    if not header:
        print(f"{args.image}: No STG1 header detected.")
        sys.exit(1)
    print(f"File:       {args.image} ({w}x{h})")
    print(f"Format:     STG1 v{header['version']}")
    print(f"Payload:    {'File' if header['is_file'] else 'Text'} ({header['payload_length']} B)")
    print(f"LSB Depth:  {header['bits']}-bit per RGB channel")
    print(f"Encrypted:  {'Yes (AES-256-GCM — decrypt in Web App)' if header['is_encrypted'] else 'No'}")


def cmd_decode(args: argparse.Namespace) -> None:
    w, h, rgb = load_rgb_bytes(args.image)
    raw_header = read_bytes_from_channels(rgb, HEADER_BYTES, 0, 1)
    header = parse_header(raw_header)
    if not header:
        sys.exit("Error: no valid STG1 steganography header found.")
    if header["is_encrypted"]:
        sys.exit(
            "Error: this image is AES-256-GCM encrypted. Open it in the StegLab Web App (index.html) to decrypt with your password."
        )

    cap = capacity_bytes(w, h, header["bits"])
    if header["payload_length"] > cap:
        sys.exit("Error: header payload length exceeds image capacity.")

    payload = read_bytes_from_channels(rgb, header["payload_length"], HEADER_CHANNELS, header["bits"])
    if header["is_file"]:
        if len(payload) < 2:
            sys.exit("Error: corrupted file payload.")
        (name_len,) = struct.unpack(">H", payload[:2])
        if 2 + name_len > len(payload):
            sys.exit("Error: truncated filename in payload.")
        filename = os.path.basename(payload[2 : 2 + name_len].decode("utf-8")) or "extracted.bin"
        file_bytes = payload[2 + name_len :]
        out_dir = Path(args.out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / filename
        out_path.write_bytes(file_bytes)
        print(f"Extracted file: {out_path} ({len(file_bytes)} B)")
    else:
        print(payload.decode("utf-8"))


def cmd_psnr(args: argparse.Namespace) -> None:
    w1, h1, rgb1 = load_rgb_bytes(args.original)
    w2, h2, rgb2 = load_rgb_bytes(args.stego)
    if (w1, h1) != (w2, h2):
        sys.exit(f"Error: dimension mismatch ({w1}x{h1} vs {w2}x{h2}).")
    psnr, mse, changed = compute_psnr(bytes(rgb1), bytes(rgb2))
    psnr_str = "inf dB" if math.isinf(psnr) else f"{psnr:.2f} dB"
    print(f"PSNR:           {psnr_str}")
    print(f"MSE:            {mse:.6f}")
    print(f"Changed pixels: {changed:,} / {w1 * h1:,} ({(changed / (w1 * h1)) * 100:.2f}%)")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="StegLab CLI — STG1 LSB image steganography")
    sub = parser.add_subparsers(dest="command", required=True)

    enc = sub.add_parser("encode", help="Hide text or a file inside a cover image (outputs PNG)")
    enc.add_argument("cover", help="Cover image path (PNG/JPEG/WebP)")
    enc.add_argument("output", help="Output stego PNG path")
    enc.add_argument("--text", help="Secret UTF-8 message to hide")
    enc.add_argument("--file", help="Path to a secret file to hide")
    enc.add_argument("--bits", type=int, choices=[1, 2, 4], default=1, help="LSBs per RGB channel (default: 1)")
    enc.set_defaults(func=cmd_encode)

    dec = sub.add_parser("decode", help="Extract hidden payload from a stego PNG")
    dec.add_argument("image", help="Stego PNG path")
    dec.add_argument("--out-dir", default=".", help="Directory for extracted file payloads")
    dec.set_defaults(func=cmd_decode)

    info = sub.add_parser("info", help="Inspect STG1 header metadata")
    info.add_argument("image", help="Image path to inspect")
    info.set_defaults(func=cmd_info)

    psnr = sub.add_parser("psnr", help="Measure PSNR / MSE between original and stego image")
    psnr.add_argument("original", help="Original cover image")
    psnr.add_argument("stego", help="Stego PNG image")
    psnr.set_defaults(func=cmd_psnr)

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()



