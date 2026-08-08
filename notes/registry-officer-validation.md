# Registry-filed officer path — live validation

Measured runs of `fetchToflerByCin` (MCA filing data, source: tofler.in) chained off
the CIN that GLEIF returns. No LLM, no search engine, no API key.

## Nykaa — FSN E-Commerce Ventures Ltd, CIN L52600MH2012PLC230136 (3.1s)

- Registered email: `nykaacompanysecretary@nykaa.com`
- Type: Public | Incorporated: 2012 | Last AGM: Aug 2025
- Paid-up: Rs 286.2 Cr | Authorised: Rs 325.0 Cr
- **13 officers with designations and DINs:**

| Designation | Name | DIN | Tenure |
|---|---|---|---|
| Managing Director | Falguni Sanjay Nayar | 00003633 | 14 years |
| CEO | Falguni Sanjay Nayar | — | 8 years |
| CFO | Padmanabhan Ganesh | — | 3 years |
| Director | Anchit Nayar | 08351358 | 7 years |
| Director | Adwaita Sanjay Nayar | 07931382 | 9 years |
| Director | Sanjay Omprakash Nayar | 00002615 | 5 years |
| Director | Anita Ramachandran | 00118188 | 11 years |
| Director | Milind Shripad Sarwate | 00109854 | 5 years |
| Director | Milan Bhagwandas Khakhar | 00394065 | 11 years |
| Director | Pradeep Parameswaran | 07206780 | 5 years |
| Director | Seshashayee Sampathiyengar Sridhara | 09247644 | 5 years |
| Director | Santosh Desai | 01237902 | 2 years |
| Additional Director | Dipak Gupta | 00004771 | 1 years |

## boAt — Imagine Marketing Ltd, CIN U52300MH2013PLC249758 (1.2s)

- Registered email: rejected as truncated (see below)
- Type: Public | Incorporated: 2013 | Last AGM: Sep 2025
- Paid-up: Rs 22.5 Cr | Authorised: Rs 35.0 Cr
- **10 officers with designations and DINs:**

| Designation | Name | DIN | Tenure |
|---|---|---|---|
| Whole-time Director | Aman Gupta | 02249682 | 13 years |
| Whole-time Director | Sameer Ashok Mehta | 02945481 | 13 years |
| CFO | Rakesh Thakur | — | 3 years |
| Company Secretary | Shreekant Jayram Sawant | — | 2 years |
| Director | Anish Kumar Saraf | 00322784 | 6 years |
| Director | Vivek Gambhir | 06527810 | 3 years |
| Director | Deven Pravinchandra Waghani | 09434542 | 5 years |
| Director | Aashish Ramdas Kamat | 06371682 | 5 years |
| Director | Anand Ramamoorthy | 05277865 | 5 years |
| Director | Purvi Sheth | 06449636 | 5 years |

## Three defects found only by running it live

1. **Label collision.** The details labels are ordinary words that recur as `<th>`
   headers in unrelated tables. Page-wide matching returned `paidUpCapital =
   "Common Directors"` and `companyType = "Address"` — confident nonsense.
   Fixed by scoping to the registered-details block.
2. **Multi-occurrence anchor.** "Registered Details" appears 4x on a live page
   (offsets 15478 / 283719 / 283929 / 286926 on boAt); the first is a nav link ~269 KB
   before the data. Anchoring on the first turned the wrong-value bug into a silent
   no-value bug. Fixed by scoring each candidate block by label count.
3. **Source-truncated email.** Tofler itself publishes boAt's address truncated:
   `iml[dot]secretarial[at]imaginemarketingindia[dot]c` — missing the final "om".
   A truncated address is worse than none: plausible, passes a naive regex, bounces
   silently. Now rejected by requiring a 2+ char TLD.

## Robots check

`tofler.in/robots.txt` permits `/company/` for all agents. Rate-limited to one
request per CIN with a normal desktop UA.
