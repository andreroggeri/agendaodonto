# Insurance portals: API or browser automation for treatment requests?

Research for [#209](https://github.com/andreroggeri/agendaodonto/issues/209). Checked on 2026-11-28.

_Written by Claude, an AI agent, on André's behalf._

## Short answer

- **Both operators must, by law, offer a TISS web service** (a standard SOAP/XML API) to the dentists in their network. The current TISS version supports dental treatment requests. So an official API route exists on paper for both.
- **Neither operator publishes the endpoint.** You get it by asking the operator's provider support. We do not know yet if they actually give it to a single dentist.
- **AMIL Dental:** the old code called the portal's internal JSON API. That API still exists in today's portal code. It works, but the terms of use ban automated access.
- **Interodonto (now Hapvida NotreDame Intermédica, "GNDI"):** the portal login now has reCAPTCHA Enterprise plus a 6-digit code by email/SMS. Unattended automation is not realistic.

**Recommendation:** ask both operators for TISS web-service access first. Until then: AMIL keeps the old internal-API approach (with the Dentist confirming each request); Interodonto stays manual, with our app preparing the data for her to paste.

## 1. What the old code did

Files (still on `main`): `backend/app/schedule/service/dental_plan/amil.py`, `interodonto.py`, `tasks.py`, `models/treatment_request.py`. Built Nov 2022 to Feb 2023.

Flow: Patient sends card number via the WhatsApp bot, a Celery task logs into the portal with the Dentist's portal login, fetches the patient's name/birth date, then (AMIL only) submits a "basic treatment" request.

- **AMIL:** plain `requests` calls to the portal's own JSON API (`www.amil.com.br/credenciado-dental/api/...`). Login = POST username + password with `idSistema: 600`, then a Bearer token. Submit = `POST /PlanoTratamento/SolicitaLiberacao/MarcaOtica/{card}` with a hard-coded plan: one consultation + four cleaning items (AMIL's own table "98" codes). No captcha was handled because none was needed.
- **Interodonto:** form-post login to the old ASP site `credenciadodental.gndi.com.br`, then scraped the patient name/age out of the HTML of the GTO form with regexes. **Submitting a request was never built** (`request_basic_treatment` raises `NotImplementedError`).
- **Security problem:** portal usernames and **passwords were stored in plain text** on the `Dentist` model (`amil_password`, `interodonto_password`). Any rebuild must encrypt them or avoid storing them.

What broke: git history has no "it broke" commit; the feature just stopped with the rest of the system. Today's checks show:

- AMIL: the current portal bundle (`static/js/main.dad5a9a7.js`) still calls `PlanoTratamento/SolicitaLiberacao/MarcaOtica/` and still uses `idSistema=600`. The old approach likely still works, but untested. The page also loads an obfuscated script that looks like a bot-detection script (Akamai-style path).
- Interodonto: the old ASP login URL now returns HTTP 403. The provider login moved to `www2.gndi.com.br/credenciados/odonto`, which loads Google reCAPTCHA Enterprise and asks for a 6-digit code sent by email and SMS ("trust this computer" lasts 15 days). The old login code cannot pass this.

## 2. The TISS standard (the official API route)

- **The law:** ANS RN 501/2022, Art. 15 §2: operators "devem dispor aos prestadores de sua rede" both web services and a portal. Art. 15 §3: the provider chooses which one to use. Art. 7: exchange must be electronic and in the current version. Art. 17: any software is fine if it follows the standard. Source: [RN 501 text (LegisWeb)](https://www.legisweb.com.br/legislacao/?id=429817).
- **Current version:** Padrão TISS September/2026; communication component 04.03.00. Source: [ANS TISS page](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/padrao-tiss-setembro-2026), [communication ZIP](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/PadroTISSComunicao_202511.zip).
- **Dental is covered.** From the 04.03.00 schemas:
  - `tissSolicitacaoProcedimentoV4_03_00.wsdl` takes a request whose choice includes `solicitacaoOdontologia` (type `cto_odontoSolicitacaoGuia`). The answer can be `autorizacaoServicoOdonto`.
  - Also useful: `tissVerificaElegibilidade` (is the card valid), `tissSolicitacaoStatusAutorizacao` (status of a request), `tissCancelaGuia`.
- **What it needs:**
  - Login: `loginPrestador` + `senhaPrestador` in the message header (`ct_loginSenha`), plus an MD5 `hash` of the message. XML digital signature is optional in the schema (`Signature minOccurs="0"`). An operator may still ask for a certificate or IP allow-listing; ask them.
  - Being an accredited provider (she already is).
  - The endpoint URL and web-service login from each operator. Neither AMIL nor GNDI publishes these publicly. AMIL's general provider material mentions "links de comunicação" for web service in the Portal do Credenciado and a "Núcleo TISS" support team ([AMIL e-billing manual v3](https://credenciado.amil.com.br/gerdoc/1573156786263manual_faturamento_eletronico_amil_v3_(1).pdf)), but that is the medical side; we found nothing dental-specific.
  - Building a SOAP client for TISS 4.03 (Python: `zeep`). It is verbose but stable; ANS forbids operators from changing the WSDLs.
- **Risk:** the law says operators must offer it, but in practice some only give it to large clinics or software vendors, or only accept billing batches (not real-time requests) this way. The only way to know is to ask.

## 3. Per portal

### AMIL Dental

| Option | What it needs | Risks |
| --- | --- | --- |
| **TISS web service** | Ask AMIL Dental provider support for the dental TISS endpoint + web-service login. SOAP client for `solicitacaoProcedimento` with `solicitacaoOdontologia`. | Unknown if AMIL Dental offers real-time dental requests by web service to a single dentist. |
| **Official public API** | None exists. | — |
| **Portal internal JSON API** (old approach) | Dentist's portal login. Re-test the old endpoints. | Terms of use forbid "qualquer aplicação que atue de modo automatizado" and reverse engineering ([AMIL terms](https://institucional.amil.com.br/termos-de-uso-e-condicoes-de-navegacao)). Worst case: her account is blocked. Endpoints can change without notice. A bot-detection script is loaded on the page. |
| **Browser automation** (Playwright) | Same login; drive the React portal. | Same terms problem, more fragile and heavier than the JSON calls. No benefit over the JSON approach today. |

Extra: AMIL Dental guides carry a **patient token** (`tokenConfirmado`, `statusTokenGuia` in the portal code). Per AMIL's 2026 beneficiary material, the patient gives the dentist a token from email/app to confirm attendance ([Amil Dental 2026 presentation](https://sisejufe.org.br/wp-content/uploads/2026/07/apresentacao-amil-dental-2026-apresentacao-amil-dental-2026.pdf)). This step needs the patient, so it stays manual whichever route we pick.

**Recommendation:** ask AMIL Dental for TISS web-service access. Meanwhile, revive the old JSON approach for card lookup + basic request, low volume, only after the Dentist taps "confirm". Accept the terms risk knowingly; it is her own account, about a handful of requests a week.

### Interodonto (Hapvida NotreDame Intermédica / GNDI)

| Option | What it needs | Risks |
| --- | --- | --- |
| **TISS web service** | Ask GNDI provider support ([Serviço de atendimento ao prestador](https://www2.gndi.com.br/servico-de-atendimento-ao-prestador); Interodonto line listed on the [GNDI odonto FAQ](https://www.gndi.com.br/atendimento/odonto)) for the dental TISS endpoint + login. | Unknown if offered for real-time dental requests. Hapvida's public TISS material is about XML file upload via its "TissNet" tool ([Hapvida TissNet guide](https://www.hapvida.com.br/autoriza/tissnet/GuiaUsoTissNet.pdf)), not a live endpoint. |
| **Official public API** | None exists. | — |
| **Browser automation** | Dentist login, plus solving reCAPTCHA Enterprise and a 6-digit email/SMS code every 15 days. | Captcha solving is not something we should do. The code means a human must step in regularly. The old ASP site now blocks plain HTTP clients (403). No public terms of use for the provider portal were found, so the rules are unclear. Submit flow was never built, so we start from zero. |

**Recommendation:** do not automate the portal. Ask GNDI for TISS web-service access. Until then, keep Interodonto manual: our app shows the card number and prepared procedure list so the Dentist can fill the portal in a minute.

## 4. What to do next

1. Dentist (or André for her) contacts AMIL Dental and GNDI provider support and asks: "Do you offer the TISS 4.03 web service for dental treatment requests (`tissSolicitacaoProcedimento` / `solicitacaoOdontologia`) to an individual accredited dentist? What URL, login and certificate do I need?"
2. If yes for either: build a small TISS SOAP client behind the same interface the old services used.
3. If no for AMIL: revive the JSON approach with confirm-before-send. If no for Interodonto: stay manual.
4. Either way, store portal/web-service passwords encrypted, never in plain text.

## Sources

- Repo code: `backend/app/schedule/service/dental_plan/amil.py`, `interodonto.py`, `backend/app/schedule/tasks.py`, `backend/app/schedule/models/dentist.py`; commits `89a1e50`, `cc518a2`, `193d069`.
- [ANS RN 501/2022](https://www.legisweb.com.br/legislacao/?id=429817), Arts. 7, 15, 16, 17.
- [ANS Padrão TISS Sept/2026](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/padrao-tiss-setembro-2026) and its communication ZIP (04.03.00 WSDL/XSD read directly).
- [AMIL terms of use](https://institucional.amil.com.br/termos-de-uso-e-condicoes-de-navegacao) (automated access clause; password sharing clause 6.2).
- AMIL Dental portal: `https://www.amil.com.br/credenciado-dental/` and its JS bundle, read 2026-11-28.
- GNDI provider dental login page: `https://www2.gndi.com.br/credenciados/odonto`, HTML read 2026-11-28 (reCAPTCHA Enterprise script, 6-digit email/SMS code, 15-day trusted device).
- [AMIL e-billing manual v3](https://credenciado.amil.com.br/gerdoc/1573156786263manual_faturamento_eletronico_amil_v3_(1).pdf) (older, medical side).
- [Hapvida TissNet guide](https://www.hapvida.com.br/autoriza/tissnet/GuiaUsoTissNet.pdf).
- [Amil Dental 2026 presentation](https://sisejufe.org.br/wp-content/uploads/2026/07/apresentacao-amil-dental-2026-apresentacao-amil-dental-2026.pdf) (patient token).
