# Third-party notices

The frontend uses the following third-party rendering and collaboration libraries:

| Package | Version range | License | Upstream |
| --- | --- | --- | --- |
| `gifuct-js` | `2.1.2` | MIT | [matt-way/gifuct-js](https://github.com/matt-way/gifuct-js) |
| `papaparse` | `5.7.0` | MIT | [mholt/PapaParse](https://github.com/mholt/PapaParse) |
| `read-excel-file` | `8.0.0` | MIT | [catamphetamine/read-excel-file](https://gitlab.com/catamphetamine/read-excel-file) |
| Rust `wgpu` | `31.0.1` (Cargo.lock) | MIT OR Apache-2.0 | [gfx-rs/wgpu](https://github.com/gfx-rs/wgpu) |
| Rust `lyon_tessellation` | `1.0.23` (Cargo.lock) | MIT OR Apache-2.0 | [nical/lyon](https://github.com/nical/lyon) |
| `@automerge/automerge` | `^3.5.0` | MIT | [automerge/automerge](https://github.com/automerge/automerge) |
| `mathjax` | `^4.1.3` | Apache-2.0 | [mathjax/MathJax](https://github.com/mathjax/MathJax) |

The corresponding license texts are included in the npm packages. The production build copies the Automerge license texts to `dist/licenses/` and the MathJax package (including its `LICENSE`) to `dist/mathjax/`.

## Complete production npm inventory

Every production build emits `/licenses/npm-inventory.json` from installed production entries in `package-lock.json`. This includes transitive dependencies and can include Node-only or optional packages not present in browser bundles. Each available upstream LICENSE/NOTICE is copied to `/licenses/npm/`, including Monaco's `ThirdPartyNotices.txt`. This project's MIT license and this document are included as well. Package/version directories remain available when older JavaScript chunks are retained across deployments.

Additional direct packages include React/React DOM, Monaco Editor, xterm.js (`@xterm/xterm`, `@xterm/addon-fit`), perfect-freehand, rbush and liquid-ripple (MIT), and PDF.js (Apache-2.0). PDF.js font, ICC and WebAssembly licenses are preserved inside `/pdfjs/standard_fonts/`, `/pdfjs/iccs/` and `/pdfjs/wasm/`; do not delete those files when publishing assets.

`@pixi/colord` omits a license file from its npm archive; the pinned upstream text and provenance are retained in `licenses/upstream/`. The MathJax font package declares Apache-2.0 but omits a standalone license file, so the MathJax Apache text is supplied. Native `@napi-rs/canvas` platform package notices use the parent package's MIT text. These supplements do not establish that every embedded upstream font/native component has been audited: review font/native binary provenance separately before distributing those binaries.

Third-party components retain their own licenses; this repository's MIT license does not relicense them. External Google Fonts requests and user-uploaded images/content are outside the npm inventory.

Authenticator enrollment uses `qrcode` (MIT) to create QR images locally. Its exact version, transitive dependencies and license files are included in the generated npm inventory. Enrollment secrets are not sent to a third-party QR service.

## Rust WASM renderer

`public/licenses/rust/inventory.json` records the resolved wasm32 Cargo dependency superset and upstream license declarations. License texts are retained alongside it and published under `/licenses/rust/`. Regenerate these files with `python3 scripts/wgpu-notices.py` after changing Cargo.lock. The application renderer itself uses this repository’s MIT license.

## Web fonts

The pages load Cormorant Garamond, DM Mono, DM Sans, Noto Sans KR and Noto Serif KR from Google Fonts at runtime (`index.html`). All five are licensed under the SIL Open Font License 1.1. The font files are not bundled; Google Fonts serves them with its own license notices. Loading them sends the browser's IP address and request headers to Google; the privacy policy discloses this.

## Trademarks and sign-in buttons

Google, YouTube and the Google "G" logo are trademarks of Google LLC. Kakao and the Kakao symbol are trademarks of Kakao Corp. NAVER is a trademark of NAVER Corp. ORCID™, the ORCID logo, and the iD logo are trademarks of ORCID, Inc. They identify the sign-in and media services only and do not imply endorsement.

The sign-in buttons follow the providers' guidelines (checked 2026-11-23):

- Google: light-theme button (#FFFFFF fill, 1px #747775 stroke, #1F1F1F text), standard-color "G" unmodified, visible text.
- Kakao: #FEE500 container, #000000 speech-bubble symbol, label #000000 85%, 12px radius. The symbol is drawn inline; replace it with the official resource from Kakao Developers ([Tools] > [Resource download] > [Kakao Login]) when updating the button.
- NAVER: the official NAVER Login guide could not be reached from the build environment. The "N" mark is a text approximation; replace it with the official NAVER Login button resource from NAVER Developers before relying on it.
- ORCID: official green iD icon (`src/assets/orcid-id.svg`), unmodified, 24px, with text that says what happens. The ORCID Public API may be used only for non-commercial purposes and its credentials belong to an individual ORCID account; a revenue-generating deployment needs ORCID member credentials.
