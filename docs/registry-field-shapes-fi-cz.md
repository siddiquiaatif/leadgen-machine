## Finland: status / address / form / businessLine detail

### businessId
```json
{
 "value": "0112038-9",
 "registrationDate": "1978-03-15",
 "source": "3"
}
```

### status
```json
"2"
```

### tradeRegisterStatus
```json
"1"
```

### registrationDate
```json
"1896-12-19"
```

### endDate
```json
null
```

### lastModified
```json
"2026-06-08T14:49:11"
```

### companyForms
```json
[
 {
  "type": "17",
  "descriptions": [
   {
    "languageCode": "1",
    "description": "Julkinen osakeyhtiö"
   },
   {
    "languageCode": "3",
    "description": "Public limited company"
   },
   {
    "languageCode": "2",
    "description": "Publikt aktiebolag"
   }
  ],
  "registrationDate": "1997-09-01",
  "version": 1,
  "source": "1"
 }
]
```

### companySituations
```json
[]
```

### mainBusinessLine
```json
{
 "type": "70100",
 "descriptions": [
  {
   "languageCode": "3",
   "description": "Activities of head offices"
  },
  {
   "languageCode": "1",
   "description": "Pääkonttorien toiminta"
  },
  {
   "languageCode": "2",
   "description": "Verksamheter som utövas av huvudkontor"
  }
 ],
 "typeCodeSet": "TOIMI4",
 "registrationDate": "2026-01-01",
 "source": "2"
}
```

### addresses
```json
[
 {
  "type": 1,
  "street": "Karakaari",
  "postCode": "02610",
  "postOffices": [
   {
    "city": "ESBO",
    "languageCode": "2",
    "municipalityCode": "049"
   },
   {
    "city": "ESPOO",
    "languageCode": "1",
    "municipalityCode": "049"
   }
  ],
  "buildingNumber": "7",
  "entrance": "",
  "apartmentNumber": "",
  "apartmentIdSuffix": "",
  "co": "",
  "registrationDate": "2019-07-01",
  "source": "0"
 },
 {
  "type": 2,
  "street": "",
  "postCode": "00045",
  "postOffices": [
   {
    "city": "NOKIA GROUP",
    "languageCode": "1",
    "municipalityCode": "091"
   },
   {
    "city": "NOKIA GROUP",
    "languageCode": "2",
    "municipalityCode": "091"
   }
  ],
  "postOfficeBox": "226",
  "buildingNumber": "",
  "entrance": "",
  "apartmentNumber": "",
  "apartmentIdSuffix": "",
  "co": "",
  "registrationDate": "2014-09-30",
  "source": "0"
 }
]
```

names[0]:
```json
{
 "name": "Nokia Oyj",
 "type": "1",
 "registrationDate": "1997-09-01",
 "version": 1,
 "source": "1"
}
```


## Czech ARES: POST name search shape

pocetCelkem: 12

top-level keys:
```
[
 "adresaDorucovaci",
 "czNace",
 "czNace2008",
 "dalsiUdaje",
 "datumAktualizace",
 "datumVzniku",
 "dic",
 "financniUrad",
 "ico",
 "icoId",
 "obchodniJmeno",
 "pravniForma",
 "pravniFormaRos",
 "primarniZdroj",
 "seznamRegistraci",
 "sidlo",
 "subRegistrSzr"
]
```

full first subject:
```json
{
 "ico": "00177041",
 "obchodniJmeno": "Škoda Auto a.s.",
 "sidlo": {
  "kodStatu": "CZ",
  "nazevStatu": "Česká republika",
  "kodKraje": 27,
  "nazevKraje": "Středočeský kraj",
  "kodOkresu": 3207,
  "nazevOkresu": "Mladá Boleslav",
  "kodObce": 535419,
  "nazevObce": "Mladá Boleslav",
  "kodUlice": 292591,
  "nazevUlice": "tř. Václava Klementa",
  "cisloDomovni": 869,
  "kodCastiObce": 402591,
  "nazevCastiObce": "Mladá Boleslav II",
  "kodAdresnihoMista": 21249407,
  "psc": 29301,
  "textovaAdresa": "tř. Václava Klementa 869, Mladá Boleslav II, 29301 Mladá Boleslav",
  "standardizaceAdresy": true,
  "typCisloDomovni": 1
 },
 "pravniForma": "121",
 "pravniFormaRos": "121",
 "financniUrad": "013",
 "datumVzniku": "1990-11-20",
 "datumAktualizace": "2026-07-31",
 "dic": "CZ00177041",
 "icoId": "00177041",
 "adresaDorucovaci": {
  "radekAdresy1": "tř. Václava Klementa 869",
  "radekAdresy2": "Mladá Boleslav II",
  "radekAdresy3": "29301 Mladá Boleslav"
 },
 "czNace2008": [
  "29100",
  "45200",
  "471",
  "47740",
  "69200",
  "702",
  "7219",
  "74300",
  "77110",
  "8532",
  "854",
  "86220",
  "93290",
  "257",
  "25610",
  "25500",
  "24",
  "00"
 ],
 "seznamRegistraci": {
  "stavZdrojeRos": "AKTIVNI",
  "stavZdrojeVr": "AKTIVNI",
  "stavZdrojeRes": "AKTIVNI",
  "stavZdrojeRzp": "AKTIVNI",
  "stavZdrojeNrpzs": "AKTIVNI",
  "stavZdrojeRpsh": "NEEXISTUJICI",
  "stavZdrojeRcns": "NEEXISTUJICI",
  "stavZdrojeSzr": "NEEXISTUJICI",
  "stavZdrojeDph": "AKTIVNI",
  "stavZdrojeSkDph": "NEEXISTUJICI",
  "stavZdrojeSd": "ZANIKLY",
  "stavZdrojeIr": "NEEXISTUJICI",
  "stavZdrojeCeu": "NEEXISTUJICI",
  "stavZdrojeRs": "AKTIVNI",
  "stavZdrojeRed": "AKTIVNI",
  "stavZdrojeMonitor": "NEEXISTUJICI"
 },
 "primarniZdroj": "ros",
 "dalsiUdaje": [
  {
   "obchodniJmeno": [
    {
     "obchodniJmeno": "ŠKODA AUTO a.s.",
     "primarniZaznam": true
    }
   ],
   "sidlo": [
    {
     "sidlo": {
      "kodStatu": "CZ",
      "nazevStatu": "Česká republika",
      "kodKraje": 27,
      "nazevKraje": "Středočeský kraj",
      "kodOkresu": 3207,
      "nazevOkresu": "Mladá Boleslav",
      "kodObce": 535419,
      "nazevObce": "Mladá Boleslav",
      "kodUlice": 292591,
      "nazevUlice": "tř. Václava Klementa",
      "cisloDomovni": 869,
      "kodCastiObce": 402591,
      "nazevCastiObce": "Mladá Boleslav II",
      "kodAdresnihoMista": 21249407,
      "psc": 29301,
      "textovaAdresa": "tř. Václava Klementa 869, Mladá Boleslav II, 29301 Mladá Boleslav",
      "standardi
```

