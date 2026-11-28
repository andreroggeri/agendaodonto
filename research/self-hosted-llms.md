# Self-hosted LLMs on the Ryzen AI Max+ 395

Research for issue #204. Researched 2026-11-28 by Claude (AI agent) on André's behalf. Not legal advice.

Cloud APIs (Anthropic, OpenAI, Google) were ruled out by André. Everything below assumes one home machine: AMD Ryzen AI Max+ 395 ("Strix Halo"), Radeon 8060S iGPU (gfx1151), 128 GB unified LPDDR5X.

## Short answer

- **Model:** Start with **Qwen3.6-35B-A3B** (Q4/Q5 GGUF). It does text, vision and tool calling, and runs at ~55-80 tokens/s on this box. Test **Gemma 4 26B-A4B** next to it on real Portuguese messages; keep whichever writes better PT-BR.
- **Server:** **llama.cpp `llama-server` with the Vulkan (RADV) backend.** It is the fastest and most stable option on this chip and exposes an OpenAI-compatible API.
- **Where:** Run it **standalone** (Linux + container or systemd) first. Join k3s later only if you want it in GitOps.
- **Fine-tuning:** Possible (Unsloth supports this chip), but **not needed to start**. Use few-shot examples of the dentist's past replies first.
- **LGPD:** Data stays in Brazil, on hardware we control. No international transfer rules apply. Health data rules (art. 11) and security duties (art. 46) still apply.

## 1. The hardware, in numbers that matter

- Memory bandwidth is the limit, around 230-256 GB/s. Token speed depends on **active** parameters, so Mixture-of-Experts (MoE) models with ~3-4B active params are fast; dense 27-32B models are slow. [llama.cpp #15021](https://github.com/ggml-org/llama.cpp/discussions/15021), [strix-halo-llm-perf](https://github.com/visorcraft/strix-halo-llm-perf)
- GPU memory is carved out of the 128 GB. AMD's own test used a 64 GB GPU slice set in BIOS. [AMD ROCm blog, May 2026](https://rocm.blogs.amd.com/artificial-intelligence/ryzen-uma-llm/README.html) Community Linux setups raise the GPU-usable share further via kernel settings; see the setup guide linked from [kyuz0/amd-strix-halo-toolboxes](https://github.com/kyuz0/amd-strix-halo-toolboxes). For our models, 64 GB for the GPU is already enough.

## 2. Models that fit and suit our use cases

| Model | Size (total / active) | Vision | Tool calling | Speed on this box | License | Fit |
|---|---|---|---|---|---|---|
| **Qwen3.6-35B-A3B** | 35B / 3B (MoE) | Yes (image, video) | Yes | ~56 tok/s ROCm, ~67 tok/s Vulkan (Q5_K_M); ~42 tok/s in Ollama (Qwen3.5 35B-A3B, Q4) | Apache-2.0 | **Default pick** |
| **Gemma 4 26B-A4B-it** | 25.2B / 3.8B (MoE) | Yes, incl. multilingual OCR and documents | Yes (native) | Not measured; similar active size to Qwen, so expect similar speed | Apache-2.0 | Strong PT-BR candidate (140+ languages) |
| Gemma 4 12B / E4B | 12B / 8B | Yes | Yes | Faster, lower quality | Apache-2.0 | Fallback / fine-tune base |
| Qwen3.8-27B (dense) | 27B / 27B | Yes | Yes | ~11 tok/s (Q5_K_M); ~17 with MTP | Apache-2.0 | Too slow for chat |
| gpt-oss-120b | 120B MoE | No (text only) | Yes | ~53 tok/s (llama-server) | Apache-2.0 | Optional, uses ~60+ GB; no vision |

Sources: [Qwen3.6-35B-A3B card](https://huggingface.co/Qwen/Qwen3.6-35B-A3B) (35B/3B, vision encoder, 262k context, tool calling, Apache-2.0, April 2026); [Gemma 4 26B-A4B card](https://huggingface.co/google/gemma-4-26B-A4B-it) (3.8B active, 256k context, 140+ languages, OCR, function calling, Apache-2.0); [Gemma 4 collection](https://huggingface.co/collections/google/gemma-4); speeds from [llama.cpp #15021](https://github.com/ggml-org/llama.cpp/discussions/15021) (Aug 2026, Qwen3.6-35B-A3B and Qwen3.8-27B, ROCm vs Vulkan), [AMD ROCm blog](https://rocm.blogs.amd.com/artificial-intelligence/ryzen-uma-llm/README.html), [strix-halo-llm-perf](https://github.com/visorcraft/strix-halo-llm-perf) (gpt-oss-120b 53.4 tok/s). Qwen3.8-27B details come from mirrors such as [NVIDIA NIM catalog](https://catalog.ngc.nvidia.com/orgs/nim/qwen/models/qwen3.8-27b/); the official card was not found.

How each use case maps:

- **Reply suggestions in the dentist's style (PT-BR):** Qwen3.6-35B-A3B or Gemma 4 26B-A4B with 5-20 real past replies in the prompt. Neither model card lists Portuguese quality specifically; this must be tested on our own messages. That test is the main open question.
- **Appointment intent (structured extraction):** Either model, with JSON output forced by llama.cpp's JSON-schema / grammar option. Small task; even Gemma 4 E4B may be enough.
- **Insurance card OCR:** Both have vision. Gemma 4 lists OCR and document parsing explicitly and lets you raise the image token budget for OCR. Test both on 10-20 real card photos (kept local).
- **Assistant chatbot with tools:** Both support tool calling. Qwen documents a `qwen3_coder` tool parser for vLLM; llama.cpp handles tool calls through the model's chat template (`--jinja`).

Memory budget: Qwen3.6-35B-A3B at Q5 is ~25 GB, Gemma 4 26B-A4B at Q5 is ~19 GB (estimates from parameter count). Both plus KV cache fit in a 64 GB GPU slice. Adding gpt-oss-120b (~60+ GB) would need most of the remaining memory; skip it.

## 3. Serving stack

| Option | Status on gfx1151 | Verdict |
|---|---|---|
| **llama.cpp `llama-server`, Vulkan RADV** | Works; fastest decode in every head-to-head found (Vulkan beat ROCm by ~2-25%). OpenAI-compatible `/v1/chat/completions`, vision via `--mmproj`, parallel slots via `--parallel`. | **Use this** |
| llama.cpp, ROCm/HIP | Works; sometimes faster prompt processing and better at very long context, slower decode. | Fallback |
| Ollama | Official docs list Ryzen AI Max+ 395; Vulkan backend available. Community reports ROCm instability on this chip. AMD's own blog used Ollama + ROCm 7.2.1. | Fine for quick tests |
| vLLM (ROCm) | vLLM docs list gfx1151 (needs ROCm ≥ 7.0.2), but AMD's ROCm Linux support matrix does not list it, and community builds need patches. No FP8 on this chip. | Not worth it at our volume |
| LM Studio | Works (AMD promotes it on this chip), GUI-first. | Desktop use only |

Sources: [llama.cpp #15021](https://github.com/ggml-org/llama.cpp/discussions/15021), [kyuz0 llama.cpp numbers](https://raw.githubusercontent.com/kyuz0/strixhalo-homelab/HEAD/AI/llamacpp-performance.md) (Qwen3-30B-A3B: Vulkan RADV 85 tok/s vs ROCm 64-68 tok/s), [kyuz0 toolboxes](https://github.com/kyuz0/amd-strix-halo-toolboxes) ("vulkan-radv: most stable and compatible"), [Ollama GPU docs](https://docs.ollama.com/gpu), [vLLM GPU install docs](https://docs.vllm.ai/en/latest/getting_started/installation/gpu.html), [ROCm system requirements](https://rocm.docs.amd.com/projects/install-on-linux/en/latest/reference/system-requirements.html).

**Speed and concurrency at our scale.** A few hundred short WhatsApp messages a day is a tiny load. A typical reply suggestion (~1,500 tokens in, ~100 out) takes roughly 2-4 s on a 3B-active MoE: prompt processing is ~150-1,100 tok/s depending on stack, generation ~55-80 tok/s. Running `--parallel 2-4` covers bursts. Throughput per request drops when requests run at once because they share the same bandwidth. Very long context slows things a lot (Qwen3-30B-A3B fell to ~12 tok/s at 130k tokens), so keep prompts short.

**Several models at once.** Run one `llama-server` process per model on different ports (for example Qwen on :8001, Gemma on :8002). Both stay loaded. Django picks the model by base URL.

## 4. Standalone vs k3s node, and the Django side

**Pick: standalone first.** Linux on the box, `llama-server` (Vulkan) in a Podman/Docker container or systemd unit, listening on the LAN.

Why not k3s first: the AMD Kubernetes device plugin targets ROCm and does not document APUs or k3s ([ROCm/k8s-device-plugin](https://github.com/ROCm/k8s-device-plugin)). Vulkan only needs `/dev/dri` mounted into the pod, which works with a privileged pod or a hostPath device, but adds setup for no gain. If you later want it in k3s: join the box as a node, taint it so only the LLM pods land there, and mount `/dev/dri`. Otherwise k3s will schedule other pods into the memory the model needs.

Django side: use the `openai` Python client with `base_url="http://<llm-host>:8001/v1"` and a dummy key, set by env var. This keeps the code provider-neutral. If Django does not run at home, connect over WireGuard/Tailscale so traffic stays encrypted; do not expose the LLM port to the internet.

## 5. LoRA fine-tuning

Feasible. Unsloth lists Strix Halo (gfx1150/1151/1152) as "Full" support on Linux, WSL and Windows ([Unsloth AMD docs](https://unsloth.ai/docs/basics/amd)). AMD's own example is QLoRA on Gemma 4 12B, rank 16, ~16k context ([AMD article](https://www.amd.com/en/developer/resources/technical-articles/2026/train-and-run-models-on-amd-gpus-with-unsloth.html)). Caveats: needs gfx1151-specific PyTorch nightly wheels, no FlashAttention 2. Training is slow next to a discrete GPU.

**Recommendation:** do not fine-tune at first. Few-shot prompting with the dentist's real replies is enough for style. Revisit a LoRA on a 12B model once we have a few hundred approved suggestions as training data. Training data is patient conversation, so it stays on the box too.

## 6. LGPD (short)

- Messages, card photos and replies are health data (sensitive, LGPD art. 11).
- Processing happens on our own hardware in Brazil, so there is **no international transfer** and ANPD Res. 19/2024 (standard contractual clauses) does not apply. That would change if any cloud fallback were added.
- Still required: a legal basis under art. 11 (e.g. health protection by a health professional, art. 11, II, f), security measures (art. 46: disk encryption, LAN-only access, no logging of prompts beyond need), and listing the processing in the clinic's records.

## 7. Running cost

No API fees. Hardware is already owned. Electricity is the only running cost: a rough estimate of ~30 W average (mostly idle, ~85-120 W under load, per [strix-halo-llm-perf](https://github.com/visorcraft/strix-halo-llm-perf)) is ~22 kWh/month, about R$20/month at ~R$0.90/kWh. Estimate only.

## Open questions to test

1. PT-BR quality and style: Qwen3.6-35B-A3B vs Gemma 4 26B-A4B on 30-50 real past conversations.
2. OCR accuracy on 10-20 real insurance card photos.
3. Tool-call reliability with our actual assistant tools through `llama-server`.
