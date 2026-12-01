# BlazeMeter Test Data: generator functions and seed lists

Owner: Quality Engineering.

This page is made from the live catalog of the TDM API on 2026-11-20 [M]. The raw JSON is in [specs/](specs/). Use it to write requirements without the online docs. To refresh it, run `python3 specs/refresh.py` (see [specs/README.md](specs/README.md)).

Counts: 81 functions, 71 seed lists, 23 card issuers, 18 example models.

Rules for requirements: see [api-reference.md](api-reference.md#1-the-model-inside-a-test-v4-test-api). A requirement is an expression. It can refer to another parameter of the same entity as `${name}`.

## Functions

### ai

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `anySeedlist(category: string)` | string | Returns random values from the specified category. | `anySeedlist("car brands") -> "Audi" ; anySeedlist("water sports") -> "Surfing"` |
| `similarValues(...args: any)` | string | Returns random similar values from the category as function arguments. | `similarValues("Coca-cola", "Fanta", "Sprite") -> "Mirinda" ; similarValues("Mars", "Snickers", "Bounty") -> "KitKat"` |

### condition

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `ifCondition(condition: boolean, trueValue: any, falseValue: any)` | any | Returns trueValue if condition is true, else it returns falseValue. Similar to conditional operator ?:. E.g.<br> ifCondition(condition, "A", "B") is the same as (condition) ? "A" : "B". | `ifCondition(10 > 15, "John", "Marika") -> "Marika"` |

### csv

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `valueOfCSV(csvFileName: string, columnName: string, outOfDataGenerator?: AnyValueGenerator)` | string | Returns a value of column from a csv. Row number is calculated based on iteration | `valueOfCSV("data.csv", "city") -> "Prague"` |
| `valueOfCSVByColumn(csvFileName: string, columnNumber: number, outOfDataGenerator?: AnyValueGenerator)` | string | Returns a value for column number from a csv. Row number is calculated based on iteration. | `valueOfCSVByColumn("data.csv", 2) -> "Prague"` |

### datetime

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `addDays(input: string, days: number)` | string | Adds a number of days to a date, or subtracts them, if it is a negative number. | `addDays("2018-12-14", 1) -> "2018-12-15" ; addDays("2018-12-14", -1) -> "2018-12-13"` |
| `addMillisecs(input: string, milliSeconds: number)` | string | Adds a number of milliseconds to a datetime, or subtracts them, if it is a negative number. | `addMillisecs("2013-02-08 11:00:00.000", 160) -> "2013-02-08 11:00:00.160"` |
| `addMonths(input: string, months: number)` | string | Adds a number of months to a date, or subtracts them, if it is a negative number. | `addMonths("2018-11-13", 1) -> "2018-12-13" ; addMonths("2018-11-13", -1) -> "2018-10-13"` |
| `addRandDays(input: string, min: number, max: number)` | string | Adds a random number of days between the min and max to the date.<br> If MAX is less than MIN, the value returned is the DATE plus the MIN minus 1 | `addRandDays("2000-01-01", 3, 10) -> "2000-01-05" ; addRandDays("2000-01-15", -10, 10) -> "2000-01-10"` |
| `addSecondsToDateTime(input: string, seconds: number)` | string | Adds a number of seconds to a datetime, or subtracts them, if it is a negative number.<br> Datetime parsing variant | `addSecondsToDateTime("2013-02-08 15:15:15", -1) -> "2013-02-08 15:15:14.000"` |
| `addSecondsToTime(input: string, seconds: number)` | string | Adds a number of seconds to a time, or subtracts them, if it is a negative number. | `addSecondsToTime("15:15:15", -1) -> "15:15:14"` |
| `addYears(input: string, years: number)` | string | Adds a number of years to a date, or subtracts them, if it is a negative number. | `addYears("2018-12-13", 1) -> "2019-12-13" ; addYears("2018-12-13", -1) -> "2017-12-13"` |
| `date(input: string, inFormat?: string)` | string | Returns date time string - if format is not defined, input is expected as ISO 8601 date/time standard | `date("2018-05-18") -> "2018-05-18 00:00:00.000" ; date("2018-05-18 09:23:22.123") -> "2018-05-18 09:23:22.123" ; date("18/05/2018", "DD/MM/YYYY") -> "2018-12-26 00:00:00.000" ; date("18/05/2018 09-23-22", "DD/MM/YYYY HH-mm-ss") -> "2018-12-26 09:23:22.000"` |
| `dateOfBirth(minAge: number, maxAge: number, input: string)` | string | Alias for function dob(minAge: number, maxAge: number, input: string) | `dateOfBirth(4, 99, "1901-12-08") -> "1861-09-18"` |
| `datetime(input: string, outFormat?: string)` | string | Returns a string as a datetime. | `datetime("2018-11-19") -> "2018-11-19 00:00:00.000" ; datetime("2018-11-19 12:13:14.567") -> "2018-11-19 12:13:14.567" ; datetime("2018-11-19 12:13:14.567", "DD/MM/YYYY") -> "19/11/2018" ; datetime("2018-11-19 12:13:14.567", "HH:mm:ss") -> "12:13:14" ; datetime("2018-11-19 12:13:14.567", "DD/MM/YYYY HH:mm:ss.SSS") -> "19/11/2018 12:13:14.567"` |
| `dayOfWeek(input: string)` | number | Alias for function dow(input: string) | `dayOfWeek("2019-10-24") -> 4` |
| `daysAfter(start: string, end: string)` | number | Returns the difference in days between the end date and the start date. | `daysAfter("2000-01-01","2000-01-05") -> 4` |
| `dob(minAge: number, maxAge: number, input: string)` | string | Determines a date of birth, given a random age between a minimum and a maximum, on a specified date. | `dob(4, 99, "1901-12-08") -> "1861-09-18"` |
| `dow(input: string)` | number | Returns the day of the week for the date specified. | `dow("2019-10-24") -> 4` |
| `formatDate(input: string, outFormat?: string)` | string | Returns a string as a datetime. | `formatDate("2018-11-19") -> "2018-11-19 00:00:00.000" ; formatDate("2018-11-19 12:13:14.567") -> "2018-11-19 12:13:14.567" ; formatDate("2018-11-19 12:13:14.567", "DD/MM/YYYY") -> "19/11/2018" ; formatDate("2018-11-19 12:13:14.567", "HH:mm:ss") -> "12:13:14" ; formatDate("2018-11-19 12:13:14.567", "DD/MM/YYYY HH:mm:ss.SSS") -> "19/11/2018 12:13:14.567"` |
| `lastDay(input: string)` | string | Returns the last day of the month that the specified date is in | `lastDay("2019-10-01") -> "2019-10-31"` |
| `now(offset?: string)` | string | Get current time in UTC zone.<br> If offset is defined get time for this zone / offset | `now() -> "2020-09-08 12:30:00.000" ; now("Europe/Prague") -> "2020-09-08 14:30:00.000" ; now("-01:00") -> "2020-09-08 11:30:00.000" ; now("+01:00") -> "2020-09-08 13:30:00.000" ; now("+00:30") -> "2020-09-08 13:00:00.000"` |
| `parseDate(input: string, inFormat?: string)` | string | Returns date time string - if format is not defined, input is expected as ISO 8601 date time standard | `parseDate("2018-05-18") -> "2018-05-18 00:00:00.000" ; parseDate("2018-05-18 09:23:22.123") -> "2018-05-18 09:23:22.123" ; parseDate("18/05/2018", "DD/MM/YYYY") -> "2018-12-26 00:00:00.000" ; parseDate("18/05/2018 09-23-22", "DD/MM/YYYY HH-mm-ss") -> "2018-12-26 09:23:22.000"` |
| `randDate(min: string, max: string)` | string | Returns a random date between the minimum and maximum values. | `randdate("2009-01-20", "2010-01-22") -> "2009-05-17 10:09:08.258"` |
| `randTime(min: string, max: string)` | string | Returns a random time between a min and max. | `randTime("00:00:00", "23:59:59") -> "12:34:01"` |
| `secondsAfter(start: string, end: string)` | number | Return the number of seconds between a start and end datetime or time. | `secondsAfter("2013-02-08 09:30:00", "2013-02-08 09:30:05") -> 5` |
| `time(input: string)` | string | Returns the time portion of a datetime in the project format. | `time("2008-02-26 12:23:22") -> "12:23:22"` |

### logical

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `and(values: boolean[])` | boolean | Performs a logical AND function on a variable list of arguments. The same as '&&' operator. | `and(true, false, true) -> false` |
| `booleanCompare(valueA: number\|string, valueB: number\|string, operator: string)` | boolean | Compares the left and right values using an operator. If left and right values are numbers,<br> a number comparison is used with the operator and if left or right values are a string,<br> a string comparison is used. | `booleanCompare(200, 201, ">") -> false ; booleanCompare(a, c, ">") -> true` |
| `not(input: boolean)` | boolean | Applies a logical NOT operation to a Boolean expression. The same '!' operator. | `not(false) -> true` |
| `or(values: boolean[])` | boolean | Perform a logical OR operation on a list of Boolean expressions. The same as '\|\|' operator. | `or(true, false, true) -> true` |

### numeric

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `abs(input: number)` | number | Returns the absolute value of the argument. | `abs(-5) -> 5` |
| `add(valueA: number, valueB: number)` | number | Adds two values together. The same as `valueA + valueB`. | `add(5, 5) -> 10` |
| `addLuhn(input: string \| number)` | number | Adds luhn checkdigit to number | `addLuhn(1234) -> "12344" ; addLuhn("01234") -> "012344"` |
| `addRand(input: number, min: number, max: number)` | number | Add random number in specified boundaries | `addRand(10,1,5) -> 13` |
| `convBase(input: number, base: number)` | string | Convert decimal input to specific base | `convBase(5,2) -> 0101` |
| `customLuhn(input: number \| string, index: number, targetLength: number, seedValue?: number \| string)` | number | Return a valid luhn number by inserting LENGTH 'random' digits after position INDEX | `customLuhn(12346789, 4, 4) -> "123434346789" ; customLuhn(12346789, 4, 4, 999) -> "123499936789" ; customLuhn("12346789", 4, 4) -> "123434346789" ; customLuhn("12346789", 4, 4, "999") -> "123499936789"` |
| `divide(valueA: number, valueB: number)` | number | Divides the first number by the second. The function expects integer or floating point numbers. The same<br> as 'valueA / valueB'. | `divide(6, 3) -> 2` |
| `elfProef(sequence: string, sign: string)` | number | Find the next 11 proof number from the sequence, + or - for the sign | `elfProef("100000003", "+") -> 100000010` |
| `exp(base: number, exponent: number)` | number | Returns the natural exponent of a specified number. The same as 'Math.pow(2, 4)' | `exp(2, 4) -> 16` |
| `luhn(input: number)` | number | Create luhn-compliant string of numbers with a specific length | `luhn(5) -> "12344"` |
| `mod(divident: number, divisor: number)` | number | Returns the modulo of two numbers. This is the remainder of the first<br> number divided by the second number. It is the same as 'divident / divisor'. | `mod(5, 2) -> 1` |
| `multiply(valueA: number, valueB: number)` | number | Multiplies the two numbers. The same as 'valueA * valueB'. | `multiply(6, 3) -> 18` |
| `randCreditCard(issuer: string)` | string | Returns a random credit card number from various issuers<br> If issuer allow various card lengths it can be specified with _NUMBER suffix<br> For example SOLO_18<br><br> Supported issuer keys:<br> AMEX - American Express<br> CHINAT - China T-Union<br> CHINAUNION - China UnionPay<br> DINNERSCLUBA - Diners Club enRoute<br> DINNERSCLUBB - Diners Club International<br> DINNERSCLUBUS - Diners Club United States & Canada<br> DISCOVERCARD - Discover Card<br> UKRCARD - UkrCard<br> RUPAY - RuPay<br> INTERPAYMENT - InterPayment<br> INSTAPAYMENT - InstaPayment<br> JCB - JCB<br> MAESTROUK - Maestro UK<br> MAESTRO - Maestro<br> DANKORT - Dankort<br> MIR - MIR<br> NPS - NPS Pridnestrovie<br> MASTERCARD - Mastercard<br> TROY - Troy<br> VISA - Visa<br> UATP - UATP<br> VERVE - Verve<br> LANKAPAY - LankaPay | `randCreditCard("MASTERCARD") -> "2439709289227044"` |
| `randDigits(minLen: number, maxLen: number)` | string | Returns a random string of digits of a length between minLen and maxLen | `randDigits(1,5) -> 2103` |
| `randInt(min: number, max: number)` | number | Returns a random integer between min and max | `randInt(10,15) -> 13` |
| `randRange(min: number, max: number, width?: number)` | string | Returns a random number between min and max. Adds 0 padding to match specified width | `randRange(10,15,3) -> "013"` |
| `sequenceGenerator(start: number = 1)` | number | Generate sequence number |  |
| `usSsn(areaCode?: string, delimiter?: string)` | string | Returns a random US SSN number with scheme valid by 2011<br> If areaCode is not set, random area code is used | `usSsn() -> "267-23-0684" ; usSsn("AL") -> "417-25-6640" ; usSsn("OH", "_") -> "278_76_0642"` |
| `usSsnNew(delimiter?: string)` | string | Returns a random US SSN number with scheme valid after 2011 | `usSsnNew() -> "787-78-1984" ; usSsnNew("/") -> "773/68/7008"` |

### special

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `randFromCSV(csvFileName: string, column: string \| number)` | string | Returns a value for column name or column number from a csv on a random row. | `randFromCSV("address.csv", 2) -> "Berlin" ; randFromCSV("address.csv", "city") -> "Madrid"` |
| `valueFromCSV(csvFileName: string, column: string \| number, rowNumber: number = 1)` | string | Returns a value for column name or column number from a csv on a specified row. | `valueFromCSV("address.csv", 2, 1) -> "Prague" ; valueFromCSV("address.csv", "city", 5) -> "Paris"` |
| `valueFromJson(jsonUrl: string, path?: string, index?: number, options?: Options)` | any | Downloads json from remote URL and evaluates it by JsonPath expression<br> Syntax reference - https://goessner.net/articles/JsonPath/<br> The function accepts optional options parameter which allows to specify authentication information and headers:<br> {<br>     auth?: {<br>         user: string,<br>         pass: string<br>     },<br>     headers?: {<br>         header_name: "header_value"<br>     }<br> } | `valueFromJson("http://www.domain.net/jsondata.json") -> object represents downloaded json data ; valueFromJson("http://www.domain.net/jsondata.json", "$.books[*].name") -> result array of evaluated path - ["War and Peace", "Invisible Man"] ; valueFromJson("http://www.domain.net/jsondata.json", "$.books[*].name", 1) -> "War and Peace" ; valueFromJson("http://www.domain.net/jsondata.json", {auth: {username: "john", password: "secret"}}) -> "War and Peace" ; valueFromJson("http://www.domain.net/jsondata.json", {auth: {type: "digest", username: "john", password: "secret"}}) -> "War and Peace" ; valueFromJson("http://www.domain.net/jsondata.json", {headers: {"X-csrf-token": "123"}}) -> "War and Peace"` |

### text

| Signature | Returns | What it does | Example |
| --- | --- | --- | --- |
| `brazilianCnpj(branchIdentifier?: number \| string)` | string | Returns Brazilian CNPJ (Cadastro Nacional de Pessoas Jurídicas) code. | `brazilianCnpj() -> "09.629.491/6260-16" ; brazilianCnpj(1) -> "99.338.251/0001-48" ; brazilianCnpj("1234") -> "76.348.888/1234-67"` |
| `brazilianCpf(fiscalRegion?: number \| string)` | string | Returns Brazilian CPF (Cadastro de Pessoas Físicas) code.<br> Valid fiscal region numbers:<br>     0,1,2,3,4,5,6,7,8,9<br> Valid fiscal region codes:<br>     DF,GO,MS,MT,TO,AC,AM,AP,PA,RO,RR,CE,MA,PI,AL,PB,PE,RN,BA,SE,MG,ES,RJ,SP,PR,SC,RS | `brazilianCpf() -> "254.444.057-09" ; brazilianCpf(1) -> "130.144.181-37" ; brazilianCpf("SP") -> "196.695.448-40"` |
| `fixedDistribution(perc: number, value: string \| number \| boolean \| bigint <, perc: number, value: string \| number \| boolean \| bigint>)` | string \| number \| boolean \| bigint | Returns random value from function arguments, number of occurrences is affected by probability argument.<br> This function tries to distribute the values exactly according to the probability numbers. | `fixedDistribution(0.5, "A", 0.3, "B", 0.2, "C") -> "A"` |
| `guid(collapse: boolean)` | number | Generates a globally unique identifier (GUID) | `guid() -> b77d409a-10cd-4a47-8e94-b0cd0ab50aa1 ; guid(false) -> b77d409a-10cd-4a47-8e94-b0cd0ab50aa1 ; guid(true) -> b77d409a10cd4a478e94b0cd0ab50aa1` |
| `italianTaxCode(firstName: string, surname: string, dobDate: string, isFemale: boolean, townCode: string)` | string | Returns Italian tax code. | `italianTaxCode("Marco", "Rossi", "1988-02-20", false, "L736") -> "RSSMRC88B20L736G"` |
| `length(input: string)` | number | Returns the number of characters in a string | `length("abc") -> 3` |
| `lorem(length: number)` |  | Returns string with given length from Lorem ipsum generated text. | `lorem(8) -> "Lorem ip"` |
| `loremParagraphs(count: number)` |  | Returns Lorem ipsum generated text with given paragraphs. | `loremParagraphs(1) -> "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed sed cursus nunc, vitae suscipit dolor."` |
| `loremSentences(count: number)` |  | Returns Lorem ipsum generated text with given sentences. | `loremSentences(2) -> "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed sed cursus nunc, vitae suscipit dolor."` |
| `loremWords(count: number)` |  | Returns Lorem ipsum generated text with given words. | `loremWords(4) -> "Lorem ipsum dolor sit"` |
| `lower(input: string)` | string | Return a string in lower case. The same as 'input.toLowerCase()' | `lower("ABC") -> "abc"` |
| `mid(input: string, startPos: number, stringLength?: number)` | string | Returns a substring starting from the given position, up to the end of the string. The same as 'input.substr(start)' | `mid("ABCDEFGHIJKL", 3, 4) -> "CDEF"` |
| `percDistribution(perc: number, value: string \| number \| boolean \| bigint <, perc: number, value: string \| number \| boolean \| bigint>)` | string \| number \| boolean \| bigint | Returns random value from function arguments, number of occurrences is affected by probability argument<br> This function is based on random numbers generator. | `percDistribution(0.5, "A", 0.3, "B", 0.2, "C") -> "B"` |
| `percval(values: string[])` | string | Returns random value from input list. Number of occurrences is affected by probability percentage | `percval("10%ten", "20%twenty", "70%seventy") -> "seventy"` |
| `randChars(minLen: number, maxLen: number, characters: string)` | string | Generate random string from given characters | `randChars(3, 10, "ABCDE") -> "ABDEEB"` |
| `randDistribution(...args: string \| number \| boolean \| bigint)` | string \| number \| boolean \| bigint | Returns random value from function arguments, probability of returned value is 1/(number of arguments) | `randDistribution(true, false) -> true ; randDistribution(1, 2, 3, 4, 5) -> 3 ; randDistribution("one", "two", "three") -> "two"` |
| `randFromList(source: string[], percnull: number)` | string | Returns random value from array or perclist | `randFromList(["one", "two", "three"]) -> "two" ; randFromList(["one", "two", "three"], 50) -> "two" or null with 50% probability ; randFromList(perclist("10%ten", "20%twenty", "70%seventy")) -> "twenty" ; randFromList(perclist("10%ten", "20%twenty", "70%seventy"), 20) -> "twenty" or null with a 20% probability` |
| `randFromSeedlist(seedListName: string, column: number = 1, percnull: number = 0)` | string | Returns random value from seedlist | `randFromSeedlist("femalenames") -> "Jenny" ; randFromSeedlist("usaddress-multicol", 1) -> "325 Beacon St" ; randFromSeedlist("usaddress-multicol", 2) -> "Boston" ; randFromSeedlist("usaddress-multicol", 1, 20) -> "325 Beacon St" or null with a 20% probability` |
| `randFromSeedlistFiltered(seedListName: string, filter: string \| RegExp, column: number = 1, filterColumn?: number)` | string | Returns random value from filtered seedlist | `randFromSeedlistFiltered("femalenames", /^Je/) -> "Jenny" ; randFromSeedlistFiltered("usaddress-multicol", /NV\|AL/, 1, 2) -> "Nevada" or "Alabama" ; randFromSeedlistFiltered("usaddress-multicol", "NV", 1, 2) -> "Nevada"` |
| `randText(minLen: number, maxLen: number)` | string | Generate random text from these characters<br> "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789" | `randText(3, 10) -> "ATrf3kJ"` |
| `randlov(percnull: number, source: seedlist \| perclist \| string[], column: number = 1)` | string | Returns random value from array, perclist function or seedlist | `randlov(10, seedlist("femalenames"), 1) -> "Jenny" ; randlov(10, perclist("10%ten", "20%twenty", "70%seventy")) -> "twenty" ; randlov(0, ["one", "two", "three"]) -> "two"` |
| `regExp(pattern: string, flags: string)` | string | Generate random string matching regular expression | `regExp("[a-z]{5,10}-[0-9]{5}") -> "dnhoxhcz-52882" ; regExp("[a-z]{5,10}-[0-9]{5}", "i") -> "sXMdM-77029" ; regExp("([a-z]{5,10})-\\1") -> "tdgzk-tdgzk" ; regExp("(1[0-2]\|0[1-9])(:[0-5]\\d){2} (A\|P)M") -> "11:21:02 AM"` |
| `spanishDni()` | string | Returns Spanish DNI (Documento Nacional de Identidad) code. | `spanishDni() -> "82775595K"` |
| `upper(input: string)` | string | Return a string in upper case. The same as 'input.toUpperCase()' | `upper("abc") -> "ABC"` |
| `uuidGenerator()` | string | Returns universally unique identifier (UUID) string | `uuidGenerator() -> "660b45c8-f8a8-4929-bb08-da9ad94f389a"` |
| `valueFromList(index: number, source: [])` | any | Returns value from array on given index position<br> First item has index 1<br> When index is bigger than number of items, modulo of length is applied to index | `valueFromList(2, [1, 2, 3, 4, 5]) => 2 ; valueFromList(8, [1, 2, 3, 4, 5]) => 3 ; valueFromList(2, ["first", "second", "third"]) => "second" ; valueFromList(4, ["first", "second", "third"]) => "first"` |
| `valueFromSeedlist(seedListName: string, index: number, column: number = 1)` | string | Returns value from seedlist on given index position<br> First item has index 1<br> When index is bigger than number of items in seedlist, modulo of seedlist length is applied to index | `valueFromSeedlist("femalenames", 10) => "Bonnie" ; valueFromSeedlist("femalenames", sequenceGenerator()) => "Amanda" -> "Ann" -> "Anna" ; valueFromSeedlist("usaddress-multicol", 2, 1) => "511 Beacon St" ; valueFromSeedlist("usaddress-multicol", 2, 2) => "Boston"` |
| `wordcap(input: string)` | string | Capitalizes a string. | `wordcap("hello world") -> "Hello World"` |

Functions of the group `ai` need an Enterprise plan [D].

## Seed lists

Use a seed list with `seedlist("<key>")`, `randlov(0, seedlist("<key>"))` or `valueFromSeedlist("<key>", <row>, <column>)`.

| Key | What it holds | Columns |
| --- | --- | --- |
| `IPV4` | A list of IPv4 addresses. | IPv4 Address |
| `IPV4-multicol` | IPv4 addresses split into 4 columns. | Part 1, Part 2, Part 3, Part 4 |
| `IPV6` | A list of IPv6 addresses. | IPv6 Address |
| `IPV6-multicol` | IPv6 addresses split into 8 columns. | Part 1, Part 2, Part 3, Part 4, Part 5, Part 6, Part 7, Part 8 |
| `MF` | Contains the values 'M' and 'F' to generate random male/female values. | Gender |
| `YN` | Contains the values 'Y' and 'N' to generate random yes/no values. | Yes/No |
| `australianpostalcodes-multicol` | Australian postal codes and corresponding city/town names. | Postal Code, City/Town |
| `bankaccountno` | A list of bank account numbers. | Bank Account Number |
| `banknames` | A list of bank names. | Bank Name |
| `colors` | A list of color names. | Color Name |
| `colorsbig-multicol` | Color names, hexadecimal values, and RGB color values. | Color Name, Hex Value, Red Value, Green Value, Blue Value |
| `companies` | A list of company names. | Company Name |
| `computergames` | A list of computer game titles. | Game Title |
| `country` | A list of country names. | Country Name |
| `creditcard` | A list of credit card numbers. | Credit Card Number |
| `currencycode` | A list of currency codes. | Currency Code |
| `dayofweek` | A list of days of the week. | Day of Week |
| `emailaddresses` | A list of email addresses. | Email Address |
| `energycompanies` | A list of energy company names. | Company Name |
| `escommunities` | A list of Spanish communities. | Community |
| `escompanies-multicol` | Spanish company names and company emails. | Company Name, Company Email |
| `femalenames` | A list of female first names. | Female First Name |
| `firstnamefemaleamerican` | A list of American female first names. | American Female First Name |
| `firstnamegerman` | A list of German first names. | German First Name |
| `firstnameitalian-multicol` | Italian first names and gender (M or F). | Italian First Name, Gender |
| `firstnamemaleamerican` | A list of American male first names. | American Male First Name |
| `firstnames` | A list of first names. | First Name |
| `firstnamespanish-multicol` | Spanish first names and gender (M or F). | Spanish First Name, Gender |
| `germanpostalcodes` | A list of German postal codes. | German Postal Code |
| `honorific-titles` | A list of honorific titles. | Honorific Title |
| `honorific-titles-german` | A list of German honorific titles. | Honorific Title |
| `iban-random` | A list of random IBANs. | IBAN |
| `icd10-multicol` | ICD-10 codes and human-readable names. | ICD-10 Code, Description |
| `indiancities` | A list of Indian cities. | Indian City |
| `ipv4-random` | A list of random IPv4 addresses. | IPv4 Address |
| `ipv6-random` | A list of random IPv6 addresses. | IPv6 Address |
| `italiancities-multicol` | Italian city, province code, province name, region code, tax code, is capital (YES or empty), min zipcode, max zipcode. | City, Province Code, Province Name, Region Code, Tax Code, Is Capital, Min Zipcode, Max Zipcode |
| `japan-zip-codes-full` | A list of Japanese zip codes. | Japanese Zip Code |
| `lastnameenglish` | A list of English last names. | English Last Name |
| `lastnamegerman` | A list of German last names. | German Last Name |
| `lastnameindian` | A list of Indian last names. | Indian Last Name |
| `lastnameitalian` | A list of Italian last names. | Italian Last Name |
| `lastnames` | A list of last names. | Last Name |
| `lastnames10` | A list of last names. | Last Name |
| `lastnamespanish` | A list of Spanish last names. | Spanish Last Name |
| `mac-random` | A list of random MAC addresses. | MAC Address |
| `malenames` | A list of male first names. | Male First Name |
| `month` | A list of month names. | Month Name |
| `spanishcities-multicol` | Spanish city name, province code, province name, community, postal codes, postal code prefix, capital (values: Capoluogo or empty). | City Name, Province Code, Province Name, Community, Postal Codes, Postal Code Prefix, Capital |
| `spcompanies-multicol` | S&P500 company name, ticker symbol, industry sector. | Company Name, Ticker Symbol, Industry Sector |
| `streetnames` | A list of street names. | Street Name |
| `swedishpostalcodes` | A list of Swedish postal codes. | Swedish Postal Code |
| `swift-bic` | A list of SWIFT/BIC codes. | SWIFT/BIC Code |
| `ukcompanies-multicol` | UK company name, street address, city, county. | Company Name, Street Address, City, County |
| `ukcounties` | A list of UK counties. | UK County |
| `ukethnicity` | A list of UK ethnicities. | UK Ethnicity |
| `ukgender` | A list of UK genders. | UK Gender |
| `ukphonenumbers` | A list of UK phone numbers. | UK Phone Number |
| `ukpostcode-multicol` | UK postal code, city, county, phone prefix. | UK Postal Code, City, County, Phone Prefix |
| `ukpostcodes-sample` | A sample list of UK postal codes. | UK Postal Code |
| `ukreligions` | A list of UK religions. | UK Religion |
| `uksortcodes` | A list of UK sort codes. | UK Sort Code |
| `uktowns` | A list of UK towns. | UK Town |
| `usaddress-multicol` | US street address, city, two-letter state abbreviation, zip code. | US Street Address, City, State, Zip Code |
| `usaddressbig-multicol` | US zip code, street address, city, two-letter state abbreviation, city alias, zip code. | US Zip Code, Street Address, City, State, City Alias, Zip Code |
| `usbanks-multicol` | US bank name, city, state, RSSD ID. | US Bank Name, City, State, RSSD ID |
| `usbanksbig-multicol` | US bank name, short bank name, address, city, country, zip code, RSSD ID. | US Bank Name, Short Bank Name, Address, City, Country, Zip Code, RSSD ID |
| `usmanufacturercompanies-multicol` | US company name, ticker symbol, industry sector. | US Company Name, Ticker Symbol, Industry Sector |
| `usretailcompanies-multicol` | US company name, ticker symbol, industry sector. | US Company Name, Ticker Symbol, Industry Sector |
| `usstates-multicol` | US state name, two-letter state abbreviation. | US State Name, State Abbreviation |
| `uszip-multicol` | US zip code, two-letter state abbreviation, city, city alias, county, area code. | US Zip Code, State Abbreviation, City, City Alias, County, Area Code |

## Card issuers

Use with `randCreditCard("<key>")`.

| Key | Name |
| --- | --- |
| `AMEX` | American Express |
| `CHINAT` | China T-Union |
| `CHINAUNION` | China UnionPay |
| `DANKORT` | Dankort |
| `DINNERSCLUBA` | Diners Club International |
| `DINNERSCLUBB` | Diners Club International |
| `DINNERSCLUBUS` | Diners Club United States & Canada |
| `DISCOVERCARD` | Discover Card |
| `INSTAPAYMENT` | InstaPayment |
| `INTERPAYMENT` | InterPayment |
| `JCB` | JCB |
| `LANKAPAY` | LankaPay |
| `MAESTRO` | Maestro |
| `MAESTROUK` | Maestro UK |
| `MASTERCARD` | Mastercard |
| `MIR` | MIR |
| `NPS` | NPS Pridnestrovie |
| `RUPAY` | RuPay |
| `TROY` | Troy |
| `UATP` | UATP |
| `UKRCARD` | UkrCard |
| `VERVE` | Verve |
| `VISA` | Visa |

## Example models

Ready-made sets of requirements. The full requirements are in [specs/generator-examples.json](specs/generator-examples.json).

| Name | Tags | Variants |
| --- | --- | --- |
| Addresses | PERSONALDATA | US Address, UK Address, Australian Address |
| UK Data Example | PERSONALDATA | UK Personal Data Examples |
| UK Driving License | PERSONALDATA | Male Driving License, Female Driving License |
| Registration Form Examples | PERSONALDATA | US Registration Form, UK Registration Form |
| Date Examples | DT | Current Day of Week, Day Offset, Last Month, Last Year, Last Working day of the Month, Next Month, Next Year, Tomorrow, Yesterday |
| Time Examples | DT | Current Time, Five Minutes Ahead, Five Minutes Behind, Random Time |
| Credit Cards | FINANCIAL | Expired Credit Card - AMEX, InValid VISA Credit Card Number, Valid Credit Card - VISA |
| Bank Details | FINANCIAL | Bank Details |
| Text Examples | TEXT | Capitalized String, Lower Case String, Random Characters, Random Value From List |
| JavaScript Examples | JavaScript | Complex Example, Pad end of String, Repeat Text, Search and Replace Example, Split String |
| JSON Examples | JSON | JSON Examples |
| SeedLists Names Examples | SeedLists | American Names, General Names, German Names, Indian Names |
| SeedLists Address Examples | SeedLists | Autralian Addresses, Indian Cities, Other Addresses, UK Addresses, US Addresses, US States |
| SeedLists Financial Examples | SeedLists | Bank Account Number, Bank Names, Credit Cards, Currency Codes, Iban Random, Swift Bic, UK Bank Sort Codes, US Bank Names, US Bank Names with Address |
| SeedLists General Examples | SeedLists | Basic Colors, Pantone Colors |
| SeedLists Network Examples | SeedLists | IPV4, IPV6, MAC Addresses |
| SeedLists UK Examples | SeedLists | Companies, Ethnicity, Gender, Phone Numbers, Religions, Bank Sort Codes |
| SeedLists US Companies | SeedLists | S&P 500 Companies, US Energy, US Manufacturers, US Retail |
