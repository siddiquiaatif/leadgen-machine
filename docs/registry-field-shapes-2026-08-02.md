# Exact response field shapes — probed 02 Aug 2026

Captured so adapter mapping is written against real payloads, not guesses.

## Norway — Enhetsregisteret

`GET https://data.brreg.no/enhetsregisteret/api/enheter?navn=Equinor&size=2`

Top-level keys of one unit:
```
[
 "_links",
 "aktivitet",
 "antallAnsatte",
 "erIKonsern",
 "forretningsadresse",
 "frivilligMvaRegistrertBeskrivelser",
 "harRegistrertAntallAnsatte",
 "historiskeNavn",
 "hjemmeside",
 "institusjonellSektorkode",
 "kapital",
 "konkurs",
 "maalform",
 "naeringskode1",
 "naeringskode2",
 "naeringskode3",
 "navn",
 "organisasjonsform",
 "organisasjonsnummer",
 "paategninger",
 "postadresse",
 "registreringsdatoAntallAnsatteEnhetsregisteret",
 "registreringsdatoAntallAnsatteNAVAaregisteret",
 "registreringsdatoEnhetsregisteret",
 "registreringsdatoForetaksregisteret",
 "registreringsdatoFrivilligMerverdiavgiftsregisteret",
 "registreringsdatoMerverdiavgiftsregisteret",
 "registreringsdatoMerverdiavgiftsregisteretEnhetsregisteret",
 "registrertIForetaksregisteret",
 "registrertIFrivillighetsregisteret",
 "registrertIMvaregisteret",
 "registrertIPartiregisteret",
 "registrertIStiftelsesregisteret",
 "respons_klasse",
 "sisteInnsendteAarsregnskap",
 "stiftelsesdato",
 "telefon",
 "underAvvikling",
 "underTvangsavviklingEllerTvangsopplosning",
 "vedtektsdato",
 "vedtektsfestetFormaal"
]
```

Full first record:
```json
{
 "organisasjonsnummer": "923609016",
 "navn": "EQUINOR ASA",
 "organisasjonsform": {
  "kode": "ASA",
  "beskrivelse": "Allmennaksjeselskap",
  "_links": {
   "self": {
    "href": "https://data.brreg.no/enhetsregisteret/api/organisasjonsformer/ASA"
   }
  }
 },
 "historiskeNavn": [
  {
   "navn": "Den norske stats oljeselskap a.s",
   "fraDato": "1995-03-12 16:23:00",
   "tilDato": "2001-05-11 08:32:09"
  },
  {
   "navn": "STATOIL ASA",
   "fraDato": "2001-05-11 08:32:09",
   "tilDato": "2007-10-01 06:44:33"
  },
  {
   "navn": "STATOILHYDRO ASA",
   "fraDato": "2007-10-01 06:44:33",
   "tilDato": "2009-11-02 07:56:24"
  },
  {
   "navn": "STATOIL ASA",
   "fraDato": "2009-11-02 07:56:24",
   "tilDato": "2018-05-16 07:05:45"
  }
 ],
 "hjemmeside": "www.equinor.com",
 "postadresse": {
  "land": "Norge",
  "landkode": "NO",
  "postnummer": "4035",
  "poststed": "STAVANGER",
  "adresse": [
   "Postboks 8500"
  ],
  "kommune": "STAVANGER",
  "kommunenummer": "1103"
 },
 "registreringsdatoEnhetsregisteret": "1995-03-12",
 "registrertIMvaregisteret": true,
 "frivilligMvaRegistrertBeskrivelser": [
  "Utleier av bygg eller anlegg"
 ],
 "naeringskode1": {
  "kode": "06.100",
  "beskrivelse": "Utvinning av råolje"
 },
 "naeringskode2": {
  "kode": "06.200",
  "beskrivelse": "Utvinning av naturgass"
 },
 "naeringskode3": {
  "kode": "19.200",
  "beskrivelse": "Produksjon av raffinerte petroleumsprodukter og fossile brenselsprodukter"
 },
 "antallAnsatte": 21393,
 "harRegistrertAntallAnsatte": true,
 "registreringsdatoFrivilligMerverdiavgiftsregisteret": "2022-09-20",
 "registreringsdatoMerverdiavgiftsregisteret": "1989-07-01",
 "registreringsdatoMerverdiavgiftsregisteretEnhetsregisteret": "2022-09-20",
 "registreringsdatoAntallAnsatteEnhetsregisteret": "2026-07-15",
 "registreringsdatoAntallAnsatteNAVAaregisteret": "2026-07-10",
 "telefon": "51 99 00 00",
 "forretningsadresse": {
  "land": "Norge",
  "landkode": "NO",
  "postnummer": "4035",
  "poststed": "STAVANGER",
  "adresse": [
   "Forusbeen 50"
  ],
  "kommune": "STAVANGER",
  "kommunenummer": "1103"
 },
 "stiftelsesdato": "1972-09-18",
 "institusjonellSektorkode": {
  "kode": "1120",
  "beskrivelse": "Statlig eide aksjeselskaper mv."
 },
 "registrertIForetaksregisteret": true,
 "registrertIStiftelsesregisteret": false,
 "registrertIFrivillighetsregisteret": false,
 "sisteInnsendteAarsregnskap": "2024",
 "konkurs": false,
 "underAvvikling": false,
 "underTvangsavviklingEllerTvangsopplosning": false,
 "maalform": "Bokmål",
 "vedtektsdato": "2026-05-12",
 "vedtektsfestetFormaal": [
  "Å utvikle, produsere o
```

Pagination block:
```json
{
 "size": 2,
 "totalElements": 179,
 "totalPages": 90,
 "number": 0
}
```

### Norway officer roles

`GET https://data.brreg.no/enhetsregisteret/api/enheter/923609016/roller`

```json
{
 "rollegrupper": [
  {
   "type": {
    "kode": "DAGL",
    "beskrivelse": "Daglig leder",
    "_links": {
     "self": {
      "href": "https://data.brreg.no/enhetsregisteret/api/roller/rollegruppetyper/DAGL"
     }
    }
   },
   "sistEndret": "2020-11-02",
   "roller": [
    {
     "type": {
      "kode": "DAGL",
      "beskrivelse": "Daglig leder",
      "_links": {
       "self": {
        "href": "https://data.brreg.no/enhetsregisteret/api/roller/rolletyper/DAGL"
       }
      }
     },
     "person": {
      "fodselsdato": "1968-05-04",
      "navn": {
       "fornavn": "Anders",
       "etternavn": "Opedal"
      },
      "erDoed": false
     },
     "avregistrert": false,
     "rekkefolge": 0
    }
   ]
  },
  {
   "type": {
    "kode": "STYR",
    "beskrivelse": "Styre",
    "_links": {
     "self": {
      "href": "https://data.brreg.no/enhetsregisteret/api/roller/rollegruppetyper/STYR"
     }
    }
   },
   "sistEndret": "2026-07-03",
   "roller": [
    {
     "type": {
      "kode": "LEDE",
      "beskrivelse": "Styrets leder",
      "_links": {
       "self": {
        "href": "https://data.brreg.no/enhetsregisteret/api/roller/rolletyper/LEDE"
       }
      }
     },
     "person": {
      "fodselsdato": "1960-04-26",
      "navn": {
       "fornavn": "Jarle Kjell",
       "etternavn": "Roth"
      },
      "erDoed": false
     },
     "avregistrert": false,
     "rekkefolge": 0
    },
    {
     "type": {
      "kode": "MEDL",
      "beskrivelse": "Styremedlem",
      "_links": {
       "self": {
        "href": "https://data.brreg.no/enhetsregisteret/api/roller/rolletyper/MEDL"
       }
      }
     },
     "person": {
      "fodselsdato": "1964-02-15",
      "navn": {
       "fornavn": "Finn Bjørn",
       "etternavn": "Ruyter"
      },
      "erDoed": false
     },
     "avregistrert": false,
     "rekkefolge": 1
    },
    {
     "type": {
      "kode": "MEDL",
      "beskrivelse": "Styremedlem",
      "_links": {
       "self": {
        "href": "https://data.brreg.no/enhetsregisteret/api/roller/rolletyper/MEDL"
       }
      }
     },
     "person": {
      "fodselsdato": "1960-07-08",
      "navn": {
       "fornavn": "Haakon Stephen",
       "etternavn": "Bruun-Hanssen"
      },
      "erDoed": false
     },
     "avregistrert": false,
     "rekkefolge": 2
    },
    {
     "type": {
      "kode": "MEDL",
      "beskrivelse": "Styremedlem",
      "_links": {
       "self": {
        "href": "https://data.brreg.no/enhetsregisteret/api/roller/rolletyper/MEDL"
       }
      }
     },
     "person": {
      "fodselsdato": "1974-0
```

## Finland — PRH v3

`GET https://avoindata.prh.fi/opendata-ytj-api/v3/companies?name=Nokia`

totalResults: 988

Top-level keys:
```
[
 "addresses",
 "businessId",
 "companyForms",
 "companySituations",
 "endDate",
 "lastModified",
 "mainBusinessLine",
 "names",
 "registeredEntries",
 "registrationDate",
 "status",
 "tradeRegisterStatus"
]
```

Full first company:
```json
{
 "businessId": {
  "value": "0194099-3",
  "registrationDate": "1978-06-09",
  "source": "3"
 },
 "names": [
  {
   "name": "Fysios Mehiläinen Oy",
   "type": "1",
   "registrationDate": "2024-07-16",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Oy",
   "type": "1",
   "registrationDate": "2017-12-31",
   "endDate": "2024-07-16",
   "version": 2,
   "source": "1"
  },
  {
   "name": "NeuroFysio Nokia",
   "type": "3",
   "registrationDate": "2025-03-31",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Ylä-Malmi",
   "type": "3",
   "registrationDate": "2018-12-13",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Länsi-Uudenmaan Fysioterapia",
   "type": "3",
   "registrationDate": "2017-12-31",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Käpylä",
   "type": "3",
   "registrationDate": "2017-12-31",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Tammisaari",
   "type": "3",
   "registrationDate": "2018-12-13",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "FysioSporttis, Kauniainen",
   "type": "3",
   "registrationDate": "2003-01-30",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Järvenpää",
   "type": "3",
   "registrationDate": "2018-12-13",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Klaukkalan Fysioterapia",
   "type": "3",
   "registrationDate": "2022-10-31",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Heseva-kuntoutus",
   "type": "3",
   "registrationDate": "2017-12-31",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Tapiola",
   "type": "3",
   "registrationDate": "2018-12-13",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "AM-Pollex Therapy",
   "type": "3",
   "registrationDate": "2022-07-08",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Raision Fysioterapia",
   "type": "3",
   "registrationDate": "2022-05-13",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Raision Hieronta",
   "type": "3",
   "registrationDate": "2022-05-13",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Runeberginkatu",
   "type": "3",
   "registrationDate": "2017-12-31",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Malmi",
   "type": "3",
   "registrationDate": "2018-12-13",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysios Selkäcenter Matinkylä",
   "type": "3",
   "registrationDate": "2017-12-31",
   "endDate": "2026-04-30",
   "version": 1,
   "source": "1"
  },
  {
   "name": "Fysio Center Jyväskylä",
   "type": "3",
   
```

