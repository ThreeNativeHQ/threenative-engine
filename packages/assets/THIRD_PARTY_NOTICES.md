# Third-party notices

The private KTX2 adapter in this package derives from `ktx2-encoder` 0.6.0, copyright 2020
Hu Song, under the MIT License. Its bundled `basis_encoder_threads.js` and
`basis_encoder_threads.wasm` derive from Basis Universal, copyright 2016–2026 Binomial LLC, under
Apache License 2.0.

The Basis build is intentionally modified from upstream commit
`1b33fd5098c6e7b58324146b8f5518cbb4cdfb72`: the wasm32 ceiling for the lower-memory ETC1S and
UASTC LDR 4x4 compressors is raised from 12 to 16 Mi texels. The conservative HDR ceiling is
unchanged. The threaded build also runs on Node and starts the caller's thread count with the
module (`basis-encoder-node-threads.patch`). The modified source patches and reproducible build are
in `scripts/`.

Build provenance:

- Emscripten 4.0.15 container digest:
  `sha256:27bc6267cb285223b8aebb7627bfebae7cb3ad2aaa0d5923b8aa5321793033e8`
- Configuration: wasm32, threaded Release (`basis_encoder_threads.js` target), `KTX2_ZSTANDARD=ON`,
  `SUPPORT_ASTCENC=OFF`, `-s EXPORT_ES6=1`
- `basis_encoder_threads.js` SHA-256:
  `2e8a6982c7767e93033faaaae7254faf0bcf10f678e33497688c62aabce8fb53`
- `basis_encoder_threads.wasm` SHA-256:
  `c0c71d78f2bfa89fcadd92982763d6e817dd759c70e61fe64d19d086eafc48f6`

The complete MIT and Apache-2.0 license texts remain available from the upstream projects:
https://github.com/gz65555/ktx2-encoder and https://github.com/BinomialLLC/basis_universal.
The Apache-2.0 text is also shipped in `LICENSES/Basis-Universal-Apache-2.0.txt`.
Basis Universal's NOTICE attribution is:

> Basis Universal™ Supercompressed GPU Texture Compression Library. Copyright © 2016–2026
> Binomial LLC. All rights reserved except as granted under the Apache 2.0 license. Basis
> Universal is a trademark of Binomial LLC.

The MIT terms for the derived `ktx2-encoder` portions are:

> Copyright (c) 2020 HU SONG
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software
> and associated documentation files (the "Software"), to deal in the Software without
> restriction, including without limitation the rights to use, copy, modify, merge, publish,
> distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions: the above copyright notice
> and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
> BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## xatlas

`vendor/xatlas/xatlas.cjs` and `xatlas.wasm` are a threaded rebuild of xatlas.js
(https://github.com/repalash/xatlas.js, MIT) at `517dae99cc547213a76ce7cbc1334df12db67c11`, the
source of the npm `xatlasjs` 0.2.0 release. xatlas is copyright 2018–2020 Jonathan Young and
contains code copyright 2013 Thekla, Inc, NVIDIA Corporation 2006 and 2012 Brandon Pelfrey, all
under the MIT License. The full notices ship in `LICENSES/xatlas-MIT.txt`.

The rebuild is modified: `scripts/xatlas-thread-count.patch` takes the thread count from the
caller, at least 2. `scripts/build-xatlas.sh` builds it with the Emscripten container above, with
`-O3`, pthreads and no assertions.

- `xatlas.cjs` SHA-256: `173b9c5b228655129af7b1ffb02bfbcf45721a1d67a9a21afb4dc09ca1970a30`
- `xatlas.wasm` SHA-256: `a71411380f486d4bef114d59157d3075f8eb4d099c82d814517264b49b187b78`

## Animation Compression Library and Realtime Math

`vendor/acl/acl-encoder.wasm` is built from the Animation Compression Library v2.2.0
(https://github.com/nfrechette/acl, commit `793c534d1b4cd9f6096e97cd050c36fb1a4bae92`, copyright 2017
Nicholas Frechette & Animation Compression Library contributors) and Realtime Math v2.4.0
(https://github.com/nfrechette/rtm, commit `d333385e302686529fc2e981e8ba64249554040d`, copyright 2018
Nicholas Frechette & Realtime Math contributors), both under the MIT License, with Emscripten 6.0.11 by
`scripts/build-acl-codec.sh`. SHA-256:
`d7aada3ceb16c0559981299a1bfbf4ffdad6f3dc81bb4bde9d34b5e24ad65856`.
The full notices ship in `LICENSES/acl-rtm-MIT.txt`.
