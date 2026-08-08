# Field set to fill for boAt (Imagine Marketing Limited)

Derived from `drizzle/schema.ts` (leads), `server/verifiedExtraction.ts`
(VerifiedExtract), `server/registry/types.ts` (RegistryEntity / RegistryOfficer),
and `server/contactHarvest.ts` (HarvestResult).

## Lead identity / firmographics (leads table)
- companyName, legalName
- website, linkedinUrl
- industry, companySize, location
- source, sourceDetail

## Company-level verified contacts (VerifiedExtract.companyEmails / companyPhones)
- email value, on-company-domain flag, role-address flag, source URL
- phone value, normalized form, kind (mobile / landline), source URL

## People (VerifiedExtract.people -> VerifiedPerson)
- name, title, role (founder / current / both), since (year)
- per-person emails, phones, linkedinUrl, source

## Registry record (RegistryEntity, jurisdiction IN / MCA)
- registryNumber (CIN), status, incorporationDate
- registeredAddress, postalCode, region
- activityCodes, paidUpCapital, employeeBand, sizeCategory, reportedRevenue
- vatNumber / GSTIN, registeredEmail, formerNames, sourceRegister, sourceAsOf

## Officers (RegistryOfficer[])
- name, role, DIN (officerNumber), appointedOn, resignedOn, isCurrent

## Harvested identifiers (HarvestResult.registryIds)
- CIN, LEI, GSTIN / VAT, EIN — each with the source page it appeared on

## AI research fields (leads)
- companyBackground, painPoints, icpRelevance
- scoreLabel, scoreValue, scoreReasoning
