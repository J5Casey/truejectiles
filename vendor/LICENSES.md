# Vendored third-party files (used by src/smartbg.js)

| File | What | License |
|------|------|---------|
| `isnet-general-use-q8.onnx` | ISNet general-use (DIS) dynamic-int8 ONNX, ~46 MB. Weights/architecture by Xuebin Qin et al. (https://github.com/xuebinqin/DIS); ONNX export from rembg (https://github.com/danielgatis/rembg, MIT); int8 conversion from https://huggingface.co/Ko033/isnet-general-use-onnx. sha256 `5039225b9a4ac3df55f185d24b7a92d640c86cc4747002d7f23351e394de03a6` | Apache-2.0 |
| `ort/ort.wasm.min.mjs`, `ort/ort-wasm-simd-threaded.mjs`, `ort/ort-wasm-simd-threaded.wasm` | onnxruntime-web 1.22.0 (npm), Microsoft | MIT (`ort/LICENSE`) |

Note: the `onnx-community/ISNet-ONNX` repo is tagged AGPL-3.0 on Hugging Face; it was deliberately not used.
BRIA RMBG (non-commercial) was also avoided.
