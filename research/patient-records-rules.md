# Brazilian rules for digital dental patient records and signatures

Research for [#201](https://github.com/andreroggeri/agendaodonto/issues/201). Researched 2026-11-28.

**Not legal advice.** This is a reading of primary sources by Claude, an AI agent, on André's behalf. Confirm with a lawyer or the CRO before relying on it.

Labels used below:

- **[LAW]**: a legal or CFO regulatory requirement, with the article cited.
- **[CFO guidance]**: official CFO guidance (manual/FAQ). Not binding text, but it is how the council reads its own rules.
- **[PRACTICE]**: common practice or our recommendation. Not required.
- **[UNCERTAIN]**: sources conflict or are silent.

## Short answers

| Question | Answer |
|---|---|
| Tablet-drawn signature valid for anamnesis/consent? | Yes for the **patient**, as evidence. No law sets a minimum signature level for the patient in a private dentist–patient relationship. It is a "simple" electronic signature, so it is weak evidence on its own. Add an audit trail and seal the PDF with the dentist's ICP-Brasil certificate. |
| Signature level for the **dentist** | **Advanced or qualified** for any electronic document the dentist signs (Lei 14.063, art. 14). **Qualified (ICP-Brasil)** for controlled-drug prescriptions and electronic atestados (art. 13). To drop paper entirely, CFO-91/2009 requires NGS2, which means **ICP-Brasil** digital signature. |
| Signature level for the **patient** | No minimum set by law. CFO says patient signature is not even mandatory, but prudent. Options, weakest to strongest: tablet-drawn + audit trail, gov.br (advanced), ICP-Brasil (qualified, few patients have one). |
| Fully paperless? | Yes. CFO-91/2009 art. 3 allows it if the system fully meets SBIS/CFM "NGS2" requirements (includes ICP-Brasil signature). Paper may be destroyed after digitization (Lei 13.787/2018). |
| Retention | **At least 20 years from the last entry** (Lei 13.787/2018, art. 6). CFO recommends keeping it **for the professional's whole life** (indefinitely). CFO-91 art. 7 says "guarda permanente" for electronically archived records. |
| LGPD for a solo dentist | Health data is sensitive. Legal basis exists without consent (legal obligation + health care). Must have security measures, a processing record, an incident process (3 business days to notify ANPD, doubled for small agents), and give patients access/copies. Encryption, access logs and backups are not named in the LGPD text but are the expected "security measures". |

## 1. Sources and what each one says

### Resolução CFO-91/2009: electronic records and NGS2 [LAW]

Source: [Resolução CFO-SEC-91/2009 (CFO official PDF)](https://sistemas.cfo.org.br/visualizar/atos/RESOLU%C3%87%C3%83O/SEC/2009/91). Still in force; it is cited by the CFO's 2026 manual.

- Adopts the "Requisitos de Segurança em Documentos Eletrônicos em Saúde" from the SBIS/CFM *Manual de Certificação para Sistemas de Registro Eletrônico em Saúde* (art. 1).
- **Art. 2**: Digitizing paper records is allowed. Files must be managed by a document management system (GED) with a proper database, indexing, and **NGS2** compliance.
- **Art. 3**: Allows computer systems for keeping records and **removes the obligation of paper**, "desde que esses sistemas atendam integralmente aos requisitos do NGS2".
- **Art. 4**: NGS1 alone does **not** allow dropping paper.
- **Art. 5**: NGS2 requires a digital signature; an **ICP-Brasil** certificate is authorized.
- **Art. 7**: Permanent retention ("guarda permanente") for records archived electronically, microfilmed or digitized.
- **Art. 8**: Paper records not digitized: minimum **10 years** from the last entry. (Now superseded upward by Lei 13.787's 20 years.)

### Código de Ética Odontológica (Resolução CFO-118/2012) [LAW]

Source: [text at Normas Legais](https://www.normaslegais.com.br/legislacao/resolucao-cfo-118-2012.htm) (CFO site has the official PDF).

- Art. 9, X: duty to "elaborar e manter atualizados os prontuários na forma das normas em vigor, incluindo os prontuários digitais".
- Art. 17: records kept in the professional's own archive, "de forma física ou digital".
- Art. 18, I: ethical infraction to deny the patient access to, or a copy of, their record.
- Art. 9, VIII and XV; art. 14: professional secrecy and privacy; failing to instruct staff on secrecy is an infraction.

### Resolução CFO-278/2025: teleodontologia [LAW]

Source: [Resolução CFO-SEC-278/2025 (CFO official PDF)](https://sistemas.cfo.org.br/visualizar/atos/RESOLU%C3%87%C3%83O/SEC/2025/278). Revokes CFO-226/2020 and 228/2020.

Newest CFO rule touching records. Relevant even outside telehealth because it shows the CFO's current view:

- Art. 5 §1: TCLE consent may be given "por meio eletrônico, gravação de áudio ou vídeo, ou outro registro digital que assegure a autenticidade, integridade e rastreabilidade da manifestação de vontade". The CFO accepts non-ICP electronic consent if it is authentic, intact and traceable.
- Art. 8 §1: record entries in chronological order, with date, signature and CRO number of the dentist, **and signature of the patient or legal representative**.
- Art. 8 §2: a digital record must be up to date, complete, and meet integrity, confidentiality and accessibility requirements.
- Art. 8 §3: patient may ask for a copy in digital or printed form.

### CFO Manual do Prontuário do Paciente em Odontologia (2026) + FAQ [CFO guidance]

Sources: [Manual (PDF, ISBN 978-65-979340-1-0)](https://website.cfo.org.br/wp-content/uploads/2026/03/CFO_Manual_do_Prontuario_Ebook.pdf), [FAQ (PDF)](https://website.cfo.org.br/wp-content/uploads/2026/03/FAQ-PERGUNTAS-FREQUENTES-1.pdf).

- Record entries need date, time, name and signature of the professional with CRO number, and the patient's "visto/assinatura" (Manual §V; FAQ 3, 41, 43).
- **Patient signature is not mandatory but prudent** (FAQ 29). Its role is to show "bilateralidade": the patient took part and agreed (FAQ 6, 45).
- Missing TCLE is not necessarily an infraction; consent may be verbal; written or filmed is safer (FAQ 12, 28).
- Witness signature cannot replace the patient's. If the patient cannot sign: fingerprint plus a companion as witness (FAQ 40).
- Minors under 16 cannot sign; 16–17 may sign with confirmation by the legal guardian (FAQ 26).
- Corrections: never erase the original. Record the correction with date, reason and signature (FAQ 8). This maps to an append-only record in software.
- Retention: Lei 13.787 says 20 years; the "safest" option is to keep records for the professional's whole life (Manual §VII; FAQ 17).
- Radiographs: the patient can ask for them back; keep a copy and a signed delivery receipt (FAQ 21, 15).
- Patient must be told, on request, who has access to the record (Manual §IV). This effectively needs an access list or log.
- Manual §VII distinguishes "Prontuário Eletrônico" (an SBIS-certified S-RES) from a "Prontuário Digital" (any computer record, may lack certification). It also admits "nem sempre é possível atender a todos os requisitos exigidos em lei" for digital records.
- Points to SBIS for checking certified software (FAQ 47). It does not say certification is mandatory.

### Lei 13.787/2018: digitization of patient records [LAW]

Source: [Planalto](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13787.htm).

- Art. 2: digitization must ensure integrity, authenticity and confidentiality. §2: use an **ICP-Brasil** certificate "ou outro padrão legalmente aceito".
- Art. 3: originals may be destroyed after digitization (after review by a records committee; the CFO manual says the committee applies to medium and large organizations).
- Art. 4: storage must protect documents from unauthorized access, use, change, reproduction and destruction.
- Art. 5: a properly digitized document has the same evidential value as the original.
- **Art. 6: after at least 20 years from the last entry, paper and digitized records may be eliminated**, or returned to the patient. Elimination must protect confidentiality.

This law covers **digitized paper**. Born-digital records fall under CFO-91 (and Lei 14.063 for signatures).

### Lei 14.063/2020: electronic signature levels [LAW]

Source: [Planalto](https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2020/lei/l14063.htm).

- Art. 4 defines three levels:
  - **Simple**: identifies the signer. A drawn signature on a tablet, a checkbox, a typed name.
  - **Advanced**: uses non-ICP certificates or other means, uniquely linked to the signer, under their sole control, and any later change is detectable. **gov.br** signatures (silver/gold account) are advanced.
  - **Qualified**: uses an ICP-Brasil certificate. Highest reliability.
- The chapter limiting scope to public-sector interactions (Chapter II, art. 2) does not cover health. Health is **Chapter IV**, which applies to health professionals generally:
  - **Art. 13**: controlled-drug prescriptions and electronic atestados are valid only with a **qualified** signature of the health professional.
  - **Art. 14**: other electronic documents signed by health professionals in their field are valid when signed with an **advanced or qualified** signature.
- The law says nothing about the **patient's** signature level.

### MP 2.200-2/2001 (ICP-Brasil) [LAW]

Source: [Planalto](https://www.planalto.gov.br/ccivil_03/mpv/antigas_2001/2200-2.htm).

- Art. 10 §1: ICP-Brasil-signed documents are presumed true as to the signers.
- Art. 10 §2: other means of proving authorship and integrity (including non-ICP) are valid "desde que admitido pelas partes como válido ou aceito pela pessoa a quem for oposto o documento". This is the legal basis for a tablet-drawn patient signature: valid if the patient agreed to that method, but without the ICP presumption, so the burden of proof is on the dentist if disputed.

### Decreto 10.278/2020: digitization of documents [LAW, context]

Source: [Planalto](https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2020/decreto/d10278.htm).

General rule for digitizing paper (not specific to health). Between private parties (art. 6), any authorship/integrity method agreed by the parties works; otherwise ICP-Brasil plus minimum metadata (art. 5). Does not apply to born-digital documents.

### LGPD (Lei 13.709/2018) [LAW]

Source: [Planalto](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm).

- Art. 5, II: health data is **sensitive** personal data.
- Art. 11, II, a and f: sensitive data may be processed **without consent** to meet a legal/regulatory obligation (keeping a record is one) and for health care by health professionals. Consent is not the right legal basis for the record itself.
- Art. 16: data may be kept after treatment ends to meet a legal obligation (the 20-year retention).
- Art. 18: patient rights (access, correction, information on sharing).
- Art. 37: keep a **record of processing operations**.
- Art. 41: appoint a data protection contact (encarregado), but small agents are exempt (below).
- **Art. 46**: adopt "medidas de segurança, técnicas e administrativas" against unauthorized access and accidental or unlawful destruction, loss, change or disclosure.
- Art. 48: notify ANPD and patients of security incidents that may cause relevant risk.

### ANPD regulations for a small controller [LAW]

- [Resolução CD/ANPD 2/2022](https://www.gov.br/anpd/pt-br/documentos-e-publicacoes/regulamentacoes-da-anpd/resolucao-cd-anpd-no-2-de-27-de-janeiro-de-2022) (small processing agents). Natural persons acting as controllers are covered (art. 2, I), so a solo dentist likely qualifies. Benefits: simplified processing record (art. 9), no mandatory encarregado but must offer a contact channel (art. 11), simplified security policy (art. 13), doubled deadlines (art. 14). Excluded only if "high risk", which needs **both** a general criterion (e.g. large scale) **and** a specific one (e.g. sensitive data) (arts. 3–4). A solo practice handles sensitive data but not at large scale, so it should stay a small agent. **[UNCERTAIN]**: "large scale" has no numeric threshold.
- [Resolução CD/ANPD 15/2024](https://www.legisweb.com.br/legislacao/?id=458235) (incident reporting): notify ANPD and patients within **3 business days** of learning that personal data was affected, when there is relevant risk. Doubled (6 business days) for small agents. Sensitive data is one of the factors that makes risk "relevant". Keep a record of all incidents, including unreported ones (we read this as 5 years; confirm in the text).
- [ANPD Guia orientativo de segurança da informação para agentes de pequeno porte (2021)](https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/anonimizado___guia_orientat-_seg_da_inf_p_atpp.pdf): **not binding**. Lists low-cost measures: security policy, staff awareness, access control, backups, encryption, updates, antivirus. Good checklist for "what is a reasonable art. 46 measure".

### SBIS/CFM software certification [UNCERTAIN]

- SBIS certifies S-RES software against NGS1/NGS2 ([SBIS certified systems](https://sbis.org.br/certificacoes/certificacao-software/)).
- CFO-91 requires the system to "atender integralmente aos requisitos do NGS2". It does **not** say the software must hold an SBIS seal. The CFO 2026 FAQ only says where to *check* a seal.
- No source found that makes SBIS certification legally mandatory for a dentist. **Common practice**: commercial vendors market the seal as proof of NGS2. A self-hosted, uncertified system can implement NGS2 requirements, but cannot easily *prove* compliance in a dispute. This is the main legal risk of going fully paperless with custom software.

## 2. Answers in detail

### Is a tablet-drawn signature valid for anamnesis and consent?

- **Patient side: yes, it is a valid simple electronic signature** [LAW: MP 2.200-2 art. 10 §2; Lei 14.063 art. 4, I]. No rule sets a higher level for the patient. CFO-278/2025 explicitly accepts consent by electronic means that ensures authenticity, integrity and traceability.
- **Weakness**: if the patient later denies signing, the dentist must prove it. A drawn image alone proves little.
- **How to make it strong** [PRACTICE]:
  1. Generate the anamnesis/TCLE as a PDF with the final content.
  2. Capture the drawn signature plus evidence: timestamp, patient name and CPF, device, optional photo of the patient at signing.
  3. Hash the PDF and store an append-only audit log.
  4. **Seal the final PDF with the dentist's ICP-Brasil certificate (PAdES)**. This locks integrity: any later change breaks the signature.
- **Stronger patient option**: gov.br signature (advanced, free, needs a silver/gold gov.br account). Slower at the chair. Good for remote consent.
- **Dentist side: a drawn signature is not enough.** Lei 14.063 art. 14 requires advanced or qualified for the professional's electronic documents. Use an **ICP-Brasil e-CPF** (A1 file, A3 token, or a cloud certificate). It is also needed for electronic atestados and controlled prescriptions (art. 13) and for NGS2.

### Can records be fully paperless?

Yes [LAW: CFO-91/2009 art. 3; Lei 13.787/2018 art. 3], if:

1. The system meets the **NGS2** requirements of the SBIS/CFM manual. Core of NGS2: ICP-Brasil digital signature on clinical documents, authentication, access control, audit trail, integrity, availability and backup.
2. Entries are signed by the dentist with **ICP-Brasil**.
3. Digitized paper keeps all information, uses ICP-Brasil (or other accepted standard), and is in a document management system with indexing (CFO-91 art. 2).
4. LGPD security measures are in place.

[UNCERTAIN] Without an SBIS seal, compliance with NGS2 is self-declared. Lower-risk option [PRACTICE]: keep everything digital, but have every signed document (anamnesis, TCLE, treatment plan, contract) as a sealed PDF (patient signature + dentist's ICP-Brasil signature). Each document then stands on its own as evidence, regardless of the software's certification.

### Retention period

- **Minimum 20 years from the last entry** [LAW: Lei 13.787/2018 art. 6]. This overrides the 10 years in CFO-91 art. 8 and in CFO Parecer 125/92.
- CFO-91 art. 7 sets "guarda permanente" for electronically archived records. The CFO 2026 manual recommends keeping records for the professional's lifetime [CFO guidance]. Reason given: possible use in forensic identification.
- Lawsuit limits for context: 3 years (Civil Code, liberal professionals) and 5 years from knowledge of the damage (Consumer Code) (CFO FAQ 17).
- For minors, the CFO FAQ cites counting from age 18 (Parecer 125/92). With 20 years from last entry, this rarely matters.
- **Recommendation**: never auto-delete clinical records. Support "return to patient" with a signed receipt.
- **Financial records**: not covered by these rules. Tax rules apply (commonly 5 years for tax documents) [UNCERTAIN: not researched here].

### Storage, encryption, access logs and backups under LGPD for a solo dentist

The LGPD does not list specific technologies. Art. 46 requires "appropriate" technical and administrative measures. For sensitive health data, "appropriate" is judged higher. Below, what each source requires and what we recommend.

| Item | Required by | Recommendation [PRACTICE] |
|---|---|---|
| Access control | LGPD art. 46; Lei 13.787 art. 4; NGS2; Código de Ética art. 14 (staff secrecy) | Individual logins per user, strong passwords + 2FA, role-based access (assistant sees schedule, not clinical notes). |
| Access/audit log | NGS2 (audit trail); CFO Manual §IV (tell patient who accessed); LGPD art. 37 | Append-only log of who viewed/changed/exported each record, with time. Never edit history: corrections are new entries (CFO FAQ 8). |
| Encryption | Not named in law. ANPD small-agent guide recommends it. | Disk encryption on the server, TLS in transit, encrypted backups. |
| Backups | Not named in law; NGS2 availability; ANPD guide; Lei 13.787 art. 4 (protect from destruction) | Automatic, encrypted, off-site backup (3-2-1 rule), with tested restore. Data must survive 20+ years: plan format migration. |
| Integrity | Lei 13.787 art. 2; CFO-278 art. 8 §2 | ICP-Brasil signature on signed documents; hashes for x-rays/exams. |
| Processing record | LGPD art. 37; simplified for small agents (ANPD Res. 2/2022 art. 9) | One-page document: what data, why, legal basis, who has access, where stored, how long. |
| Privacy notice + contact channel | LGPD art. 9, 18; ANPD Res. 2/2022 art. 11 | Short notice at the clinic and on any patient-facing page; an email for data requests. |
| Patient access / copy | Código de Ética art. 18, I; CFO-278 art. 8 §3; LGPD art. 18 | One-click PDF export of the full record; log the delivery. |
| Incident response | LGPD art. 48; ANPD Res. 15/2024 | Short written plan. Notify ANPD and patients in 6 business days (small agent). |
| Consent for images/marketing | CFO Manual §L; Código de Ética art. 14, III | Separate, revocable authorization for using photos/data beyond care. Not needed for the clinical record itself. |
| Encarregado (DPO) | LGPD art. 41 | Not required for small agents. Dentist acts as contact. |

Self-hosting note [PRACTICE]: a single box in the office is the biggest risk to the 20-year retention and to availability (theft, fire, disk failure). Off-site encrypted backup is the minimum. If a cloud provider holds data, it is an "operador" under LGPD and needs a contract with data protection terms.

## 3. Open points / uncertain

- Whether an uncertified (no SBIS seal) system meeting NGS2 in substance satisfies CFO-91 art. 3. No source answers this.
- The SBIS manual is now in later versions than v3.3 cited by CFO-91. Which version the CFO expects is not stated.
- No court decision was reviewed on tablet-drawn signatures in dental records. Courts generally accept non-ICP signatures with good evidence under MP 2.200-2 art. 10 §2, but this was not verified here.
- Incident record retention period in ANPD Res. 15/2024 (we read 5 years) should be confirmed in the official text.
- Retention of financial/tax records was not researched.

## 4. What this means for the Patient records phase

Requirements to carry forward (our picks):

1. Dentist signs with an **ICP-Brasil certificate**; the app produces **PAdES-signed PDFs** for anamnesis, TCLE, treatment plan and contract.
2. Patient signs on a **tablet** with an evidence trail (timestamp, identity, document hash). Offer **gov.br** signing for remote consent later.
3. Clinical records are **append-only**: corrections are new, signed entries.
4. **Access log** per patient record, viewable and exportable for patient requests.
5. **No automatic deletion**; minimum 20 years, default forever.
6. Encrypted at rest and in transit; **encrypted off-site backups** with restore tests.
7. Patient **full-record export** (PDF + images) with delivery receipt.
8. A one-page LGPD processing record and incident plan (documents, not code).
