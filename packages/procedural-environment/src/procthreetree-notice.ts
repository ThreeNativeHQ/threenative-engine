import type { IArborNotice } from "../vendor/arbor.js";

/** `LICENSES/ProcThreeTree-MIT.txt`, inlined so a bake reads no file. The specs compare the two. */
const licenseText = `MIT License

Copyright (c) 2026 SamG-Coder and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
`;

/** A GLB is copied without this package, so each one carries the donor's whole notice and revision. */
export const procThreeTreeNotice = (part: string): IArborNotice => ({
  copyright: `${part} adapted from ProcThreeTree, MIT, Copyright (c) 2026 SamG-Coder and contributors`,
  extras: {
    license: "MIT",
    licenseText,
    revision: "2bb8c3a6348533b3d3d4b739ebeff6338530f264",
    source: "https://github.com/SamG-Coder/ProcThreeTree",
  },
});
