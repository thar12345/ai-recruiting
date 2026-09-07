begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- M2 / PUB-03. Helpers are deliberately ungranted: external callers enter the
-- active-Member protected command/read doors, never supply prechecked identities.
-- JavaScript's limits count UTF-16 code units, not PostgreSQL text code points.
create function private.contact_identifier_utf16_length(p_value text)
returns integer language sql immutable strict
set search_path = ''
as $function$
  select coalesce(pg_catalog.sum(
    case when pg_catalog.ascii(character.value) > 65535 then 2 else 1 end
  ), 0)::integer
  from pg_catalog.unnest(pg_catalog.regexp_split_to_array(p_value, '')) as character(value)
  where character.value <> '';
$function$;

-- Node 24.19.0 / Unicode 17.0 compatibility over the pinned PostgreSQL image.
-- A read-only complete scalar comparison found exactly 37 additional NFKC
-- one-character mappings and 55 additional lowercase mappings. Preserve them
-- explicitly; never weaken the existing TypeScript identity normalizer.
-- Cased/Case_Ignorable ranges make Greek final-sigma context independent of
-- the database ICU version, including adjacent newly assigned cased letters.
create function private.contact_identifier_cased(p_character text)
returns boolean language sql immutable strict set search_path = ''
as $function$
  select pg_catalog.char_length(p_character) = 1 and pg_catalog.ascii(p_character) <@
    $cased_ranges$
{[65,91),[97,123),[170,171),[181,182),[186,187),[192,215),[216,247),[248,443),
[444,448),[452,660),[662,697),[704,706),[736,741),[837,838),[880,884),[886,888),
[890,894),[895,896),[902,903),[904,907),[908,909),[910,930),[931,1014),[1015,1154),
[1162,1328),[1329,1367),[1376,1417),[4256,4294),[4295,4296),[4301,4302),[4304,4347),[4348,4352),
[5024,5110),[5112,5118),[7296,7307),[7312,7355),[7357,7360),[7424,7616),[7680,7958),[7960,7966),
[7968,8006),[8008,8014),[8016,8024),[8025,8026),[8027,8028),[8029,8030),[8031,8062),[8064,8117),
[8118,8125),[8126,8127),[8130,8133),[8134,8141),[8144,8148),[8150,8156),[8160,8173),[8178,8181),
[8182,8189),[8305,8306),[8319,8320),[8336,8349),[8450,8451),[8455,8456),[8458,8468),[8469,8470),
[8473,8478),[8484,8485),[8486,8487),[8488,8489),[8490,8494),[8495,8501),[8505,8506),[8508,8512),
[8517,8522),[8526,8527),[8544,8576),[8579,8581),[9398,9450),[11264,11493),[11499,11503),[11506,11508),
[11520,11558),[11559,11560),[11565,11566),[42560,42606),[42624,42654),[42786,42888),[42891,42895),[42896,42973),
[42993,42999),[43000,43003),[43824,43867),[43868,43882),[43888,43968),[64256,64263),[64275,64280),[65313,65339),
[65345,65371),[66560,66640),[66736,66772),[66776,66812),[66928,66939),[66940,66955),[66956,66963),[66964,66966),
[66967,66978),[66979,66994),[66995,67002),[67003,67005),[67456,67457),[67459,67462),[67463,67505),[67506,67515),
[68736,68787),[68800,68851),[68944,68966),[68976,68998),[71840,71904),[93760,93824),[93856,93881),[93883,93908),
[119808,119893),[119894,119965),[119966,119968),[119970,119971),[119973,119975),[119977,119981),[119982,119994),[119995,119996),
[119997,120004),[120005,120070),[120071,120075),[120077,120085),[120086,120093),[120094,120122),[120123,120127),[120128,120133),
[120134,120135),[120138,120145),[120146,120486),[120488,120513),[120514,120539),[120540,120571),[120572,120597),[120598,120629),
[120630,120655),[120656,120687),[120688,120713),[120714,120745),[120746,120771),[120772,120780),[122624,122634),[122635,122655),
[122661,122667),[122928,122990),[125184,125252),[127280,127306),[127312,127338),[127344,127370)}
$cased_ranges$::int4multirange;
$function$;

create function private.contact_identifier_case_ignorable(p_character text)
returns boolean language sql immutable strict set search_path = ''
as $function$
  select pg_catalog.char_length(p_character) = 1 and pg_catalog.ascii(p_character) <@
    $case_ignorable_ranges$
{[39,40),[46,47),[58,59),[94,95),[96,97),[168,169),[173,174),[175,176),
[180,181),[183,185),[688,880),[884,886),[890,891),[900,902),[903,904),[1155,1162),
[1369,1370),[1375,1376),[1425,1470),[1471,1472),[1473,1475),[1476,1478),[1479,1480),[1524,1525),
[1536,1542),[1552,1563),[1564,1565),[1600,1601),[1611,1632),[1648,1649),[1750,1758),[1759,1769),
[1770,1774),[1807,1808),[1809,1810),[1840,1867),[1958,1969),[2027,2038),[2042,2043),[2045,2046),
[2070,2094),[2137,2140),[2184,2185),[2192,2194),[2199,2208),[2249,2307),[2362,2363),[2364,2365),
[2369,2377),[2381,2382),[2385,2392),[2402,2404),[2417,2418),[2433,2434),[2492,2493),[2497,2501),
[2509,2510),[2530,2532),[2558,2559),[2561,2563),[2620,2621),[2625,2627),[2631,2633),[2635,2638),
[2641,2642),[2672,2674),[2677,2678),[2689,2691),[2748,2749),[2753,2758),[2759,2761),[2765,2766),
[2786,2788),[2810,2816),[2817,2818),[2876,2877),[2879,2880),[2881,2885),[2893,2894),[2901,2903),
[2914,2916),[2946,2947),[3008,3009),[3021,3022),[3072,3073),[3076,3077),[3132,3133),[3134,3137),
[3142,3145),[3146,3150),[3157,3159),[3170,3172),[3201,3202),[3260,3261),[3263,3264),[3270,3271),
[3276,3278),[3298,3300),[3328,3330),[3387,3389),[3393,3397),[3405,3406),[3426,3428),[3457,3458),
[3530,3531),[3538,3541),[3542,3543),[3633,3634),[3636,3643),[3654,3663),[3761,3762),[3764,3773),
[3782,3783),[3784,3791),[3864,3866),[3893,3894),[3895,3896),[3897,3898),[3953,3967),[3968,3973),
[3974,3976),[3981,3992),[3993,4029),[4038,4039),[4141,4145),[4146,4152),[4153,4155),[4157,4159),
[4184,4186),[4190,4193),[4209,4213),[4226,4227),[4229,4231),[4237,4238),[4253,4254),[4348,4349),
[4957,4960),[5906,5909),[5938,5940),[5970,5972),[6002,6004),[6068,6070),[6071,6078),[6086,6087),
[6089,6100),[6103,6104),[6109,6110),[6155,6160),[6211,6212),[6277,6279),[6313,6314),[6432,6435),
[6439,6441),[6450,6451),[6457,6460),[6679,6681),[6683,6684),[6742,6743),[6744,6751),[6752,6753),
[6754,6755),[6757,6765),[6771,6781),[6783,6784),[6823,6824),[6832,6878),[6880,6892),[6912,6916),
[6964,6965),[6966,6971),[6972,6973),[6978,6979),[7019,7028),[7040,7042),[7074,7078),[7080,7082),
[7083,7086),[7142,7143),[7144,7146),[7149,7150),[7151,7154),[7212,7220),[7222,7224),[7288,7294),
[7376,7379),[7380,7393),[7394,7401),[7405,7406),[7412,7413),[7416,7418),[7468,7531),[7544,7545),
[7579,7680),[8125,8126),[8127,8130),[8141,8144),[8157,8160),[8173,8176),[8189,8191),[8203,8208),
[8216,8218),[8228,8229),[8231,8232),[8234,8239),[8288,8293),[8294,8304),[8305,8306),[8319,8320),
[8336,8349),[8400,8433),[11388,11390),[11503,11506),[11631,11632),[11647,11648),[11744,11776),[11823,11824),
[12293,12294),[12330,12334),[12337,12342),[12347,12348),[12441,12447),[12540,12543),[40981,40982),[42232,42238),
[42508,42509),[42607,42611),[42612,42622),[42623,42624),[42652,42656),[42736,42738),[42752,42786),[42864,42865),
[42888,42891),[42993,42997),[43000,43002),[43010,43011),[43014,43015),[43019,43020),[43045,43047),[43052,43053),
[43204,43206),[43232,43250),[43263,43264),[43302,43310),[43335,43346),[43392,43395),[43443,43444),[43446,43450),
[43452,43454),[43471,43472),[43493,43495),[43561,43567),[43569,43571),[43573,43575),[43587,43588),[43596,43597),
[43632,43633),[43644,43645),[43696,43697),[43698,43701),[43703,43705),[43710,43712),[43713,43714),[43741,43742),
[43756,43758),[43763,43765),[43766,43767),[43867,43872),[43881,43884),[44005,44006),[44008,44009),[44013,44014),
[64286,64287),[64434,64451),[65024,65040),[65043,65044),[65056,65072),[65106,65107),[65109,65110),[65279,65280),
[65287,65288),[65294,65295),[65306,65307),[65342,65343),[65344,65345),[65392,65393),[65438,65440),[65507,65508),
[65529,65532),[66045,66046),[66272,66273),[66422,66427),[67456,67462),[67463,67505),[67506,67515),[68097,68100),
[68101,68103),[68108,68112),[68152,68155),[68159,68160),[68325,68327),[68900,68904),[68942,68943),[68969,68974),
[68975,68976),[69291,69293),[69317,69318),[69370,69376),[69446,69457),[69506,69510),[69633,69634),[69688,69703),
[69744,69745),[69747,69749),[69759,69762),[69811,69815),[69817,69819),[69821,69822),[69826,69827),[69837,69838),
[69888,69891),[69927,69932),[69933,69941),[70003,70004),[70016,70018),[70070,70079),[70089,70093),[70095,70096),
[70191,70194),[70196,70197),[70198,70200),[70206,70207),[70209,70210),[70367,70368),[70371,70379),[70400,70402),
[70459,70461),[70464,70465),[70502,70509),[70512,70517),[70587,70593),[70606,70607),[70608,70609),[70610,70611),
[70625,70627),[70712,70720),[70722,70725),[70726,70727),[70750,70751),[70835,70841),[70842,70843),[70847,70849),
[70850,70852),[71090,71094),[71100,71102),[71103,71105),[71132,71134),[71219,71227),[71229,71230),[71231,71233),
[71339,71340),[71341,71342),[71344,71350),[71351,71352),[71453,71454),[71455,71456),[71458,71462),[71463,71468),
[71727,71736),[71737,71739),[71995,71997),[71998,71999),[72003,72004),[72148,72152),[72154,72156),[72160,72161),
[72193,72203),[72243,72249),[72251,72255),[72263,72264),[72273,72279),[72281,72284),[72330,72343),[72344,72346),
[72544,72545),[72546,72549),[72550,72551),[72752,72759),[72760,72766),[72767,72768),[72850,72872),[72874,72881),
[72882,72884),[72885,72887),[73009,73015),[73018,73019),[73020,73022),[73023,73030),[73031,73032),[73104,73106),
[73109,73110),[73111,73112),[73177,73178),[73459,73461),[73472,73474),[73526,73531),[73536,73537),[73538,73539),
[73562,73563),[78896,78913),[78919,78934),[90398,90410),[90413,90416),[92912,92917),[92976,92983),[92992,92996),
[93504,93507),[93547,93549),[94031,94032),[94095,94112),[94176,94178),[94179,94181),[94194,94196),[110576,110580),
[110581,110588),[110589,110591),[113821,113823),[113824,113828),[118528,118574),[118576,118599),[119143,119146),[119155,119171),
[119173,119180),[119210,119214),[119362,119365),[121344,121399),[121403,121453),[121461,121462),[121476,121477),[121499,121504),
[121505,121520),[122880,122887),[122888,122905),[122907,122914),[122915,122917),[122918,122923),[122928,122990),[123023,123024),
[123184,123198),[123566,123567),[123628,123632),[124139,124144),[124398,124400),[124643,124644),[124646,124647),[124654,124656),
[124661,124662),[124671,124672),[125136,125143),[125252,125260),[127995,128000),[917505,917506),[917536,917632),[917760,918000)}
$case_ignorable_ranges$::int4multirange;
$function$;

create function private.contact_identifier_nfkc(p_value text)
returns text language sql immutable strict set search_path = ''
as $function$
  select pg_catalog.normalize(pg_catalog.translate(p_value,
    $nfkc_from$꟱𜳖𜳗𜳘𜳙𜳚𜳛𜳜𜳝𜳞𜳟𜳠𜳡𜳢𜳣𜳤𜳥𜳦𜳧𜳨𜳩𜳪𜳫𜳬𜳭𜳮𜳯𜳰𜳱𜳲𜳳𜳴𜳵𜳶𜳷𜳸𜳹$nfkc_from$,
    $nfkc_to$SABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$nfkc_to$), 'NFKC');
$function$;

create function private.contact_identifier_lower(p_value text)
returns text language plpgsql immutable strict set search_path = ''
as $function$
declare
  characters text[];
  character text;
  lowered text := '';
  before_cased boolean := false;
  after_cased boolean;
  current_index integer;
  next_index integer;
begin
  if pg_catalog.strpos(p_value, 'Σ') > 0 then
    characters := pg_catalog.regexp_split_to_array(p_value, '');
    for current_index in 1..pg_catalog.cardinality(characters) loop
      character := characters[current_index];
      if character = 'Σ' then
        after_cased := false;
        next_index := current_index + 1;
        while next_index <= pg_catalog.cardinality(characters) loop
          if not private.contact_identifier_case_ignorable(characters[next_index]) then
            after_cased := private.contact_identifier_cased(characters[next_index]);
            exit;
          end if;
          next_index := next_index + 1;
        end loop;
        lowered := lowered || case when before_cased and not after_cased then 'ς' else 'σ' end;
      else lowered := lowered || character;
      end if;
      if not private.contact_identifier_case_ignorable(character) then
        before_cased := private.contact_identifier_cased(character);
      end if;
    end loop;
  else lowered := p_value;
  end if;
  return pg_catalog.translate(pg_catalog.lower(lowered collate pg_catalog."unicode"),
    $lower_from$ᲉꟋꟌ꟎꟒꟔ꟚꟜ𐵐𐵑𐵒𐵓𐵔𐵕𐵖𐵗𐵘𐵙𐵚𐵛𐵜𐵝𐵞𐵟𐵠𐵡𐵢𐵣𐵤𐵥𖺠𖺡𖺢𖺣𖺤𖺥𖺦𖺧𖺨𖺩𖺪𖺫𖺬𖺭𖺮𖺯𖺰𖺱𖺲𖺳𖺴𖺵𖺶𖺷𖺸$lower_from$,
    $lower_to$ᲊɤꟍ꟏ꟓꟕꟛƛ𐵰𐵱𐵲𐵳𐵴𐵵𐵶𐵷𐵸𐵹𐵺𐵻𐵼𐵽𐵾𐵿𐶀𐶁𐶂𐶃𐶄𐶅𖺻𖺼𖺽𖺾𖺿𖻀𖻁𖻂𖻃𖻄𖻅𖻆𖻇𖻈𖻉𖻊𖻋𖻌𖻍𖻎𖻏𖻐𖻑𖻒𖻓$lower_to$);
end
$function$;

create function private.prepare_contact_identifier(p_value text)
returns text language plpgsql immutable
set search_path = ''
as $function$
declare
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  prepared text;
  character text;
  ordinal integer;
begin
  if p_value is null or private.contact_identifier_utf16_length(p_value) > 2048 then
    return null;
  end if;
  prepared := pg_catalog.btrim(private.contact_identifier_nfkc(p_value), whitespace);
  if prepared = '' then return null; end if;
  foreach character in array pg_catalog.regexp_split_to_array(prepared, '') loop
    ordinal := pg_catalog.ascii(character);
    if ordinal <= 8 or ordinal between 14 and 31 or ordinal = 127
      or pg_catalog.strpos(whitespace, character) > 0 then
      return null;
    end if;
  end loop;
  return prepared;
end
$function$;

-- Exact ECMAScript \p{L}/\p{N} membership, generated with pinned Node 24.19.0,
-- Unicode 17.0. PostgreSQL [:alnum:] omits non-decimal numbers.
-- Half-open scalar ranges stay byte-for-byte checked against the pinned JS
-- runtime by publication-normalizer-vectors.test.ts; runtime upgrades must
-- deliberately refresh this contract, not silently change suppression identity.
create function private.contact_identifier_letter_or_number(p_character text)
returns boolean language sql immutable strict set search_path = ''
as $function$
  select pg_catalog.char_length(p_character) = 1 and pg_catalog.ascii(p_character) <@
    $letter_number_ranges$
{[48,58),[65,91),[97,123),[170,171),[178,180),[181,182),[185,187),[188,191),
[192,215),[216,247),[248,706),[710,722),[736,741),[748,749),[750,751),[880,885),
[886,888),[890,894),[895,896),[902,903),[904,907),[908,909),[910,930),[931,1014),
[1015,1154),[1162,1328),[1329,1367),[1369,1370),[1376,1417),[1488,1515),[1519,1523),[1568,1611),
[1632,1642),[1646,1648),[1649,1748),[1749,1750),[1765,1767),[1774,1789),[1791,1792),[1808,1809),
[1810,1840),[1869,1958),[1969,1970),[1984,2027),[2036,2038),[2042,2043),[2048,2070),[2074,2075),
[2084,2085),[2088,2089),[2112,2137),[2144,2155),[2160,2184),[2185,2192),[2208,2250),[2308,2362),
[2365,2366),[2384,2385),[2392,2402),[2406,2416),[2417,2433),[2437,2445),[2447,2449),[2451,2473),
[2474,2481),[2482,2483),[2486,2490),[2493,2494),[2510,2511),[2524,2526),[2527,2530),[2534,2546),
[2548,2554),[2556,2557),[2565,2571),[2575,2577),[2579,2601),[2602,2609),[2610,2612),[2613,2615),
[2616,2618),[2649,2653),[2654,2655),[2662,2672),[2674,2677),[2693,2702),[2703,2706),[2707,2729),
[2730,2737),[2738,2740),[2741,2746),[2749,2750),[2768,2769),[2784,2786),[2790,2800),[2809,2810),
[2821,2829),[2831,2833),[2835,2857),[2858,2865),[2866,2868),[2869,2874),[2877,2878),[2908,2910),
[2911,2914),[2918,2928),[2929,2936),[2947,2948),[2949,2955),[2958,2961),[2962,2966),[2969,2971),
[2972,2973),[2974,2976),[2979,2981),[2984,2987),[2990,3002),[3024,3025),[3046,3059),[3077,3085),
[3086,3089),[3090,3113),[3114,3130),[3133,3134),[3160,3163),[3164,3166),[3168,3170),[3174,3184),
[3192,3199),[3200,3201),[3205,3213),[3214,3217),[3218,3241),[3242,3252),[3253,3258),[3261,3262),
[3292,3295),[3296,3298),[3302,3312),[3313,3315),[3332,3341),[3342,3345),[3346,3387),[3389,3390),
[3406,3407),[3412,3415),[3416,3426),[3430,3449),[3450,3456),[3461,3479),[3482,3506),[3507,3516),
[3517,3518),[3520,3527),[3558,3568),[3585,3633),[3634,3636),[3648,3655),[3664,3674),[3713,3715),
[3716,3717),[3718,3723),[3724,3748),[3749,3750),[3751,3761),[3762,3764),[3773,3774),[3776,3781),
[3782,3783),[3792,3802),[3804,3808),[3840,3841),[3872,3892),[3904,3912),[3913,3949),[3976,3981),
[4096,4139),[4159,4170),[4176,4182),[4186,4190),[4193,4194),[4197,4199),[4206,4209),[4213,4226),
[4238,4239),[4240,4250),[4256,4294),[4295,4296),[4301,4302),[4304,4347),[4348,4681),[4682,4686),
[4688,4695),[4696,4697),[4698,4702),[4704,4745),[4746,4750),[4752,4785),[4786,4790),[4792,4799),
[4800,4801),[4802,4806),[4808,4823),[4824,4881),[4882,4886),[4888,4955),[4969,4989),[4992,5008),
[5024,5110),[5112,5118),[5121,5741),[5743,5760),[5761,5787),[5792,5867),[5870,5881),[5888,5906),
[5919,5938),[5952,5970),[5984,5997),[5998,6001),[6016,6068),[6103,6104),[6108,6109),[6112,6122),
[6128,6138),[6160,6170),[6176,6265),[6272,6277),[6279,6313),[6314,6315),[6320,6390),[6400,6431),
[6470,6510),[6512,6517),[6528,6572),[6576,6602),[6608,6619),[6656,6679),[6688,6741),[6784,6794),
[6800,6810),[6823,6824),[6917,6964),[6981,6989),[6992,7002),[7043,7073),[7086,7142),[7168,7204),
[7232,7242),[7245,7294),[7296,7307),[7312,7355),[7357,7360),[7401,7405),[7406,7412),[7413,7415),
[7418,7419),[7424,7616),[7680,7958),[7960,7966),[7968,8006),[8008,8014),[8016,8024),[8025,8026),
[8027,8028),[8029,8030),[8031,8062),[8064,8117),[8118,8125),[8126,8127),[8130,8133),[8134,8141),
[8144,8148),[8150,8156),[8160,8173),[8178,8181),[8182,8189),[8304,8306),[8308,8314),[8319,8330),
[8336,8349),[8450,8451),[8455,8456),[8458,8468),[8469,8470),[8473,8478),[8484,8485),[8486,8487),
[8488,8489),[8490,8494),[8495,8506),[8508,8512),[8517,8522),[8526,8527),[8528,8586),[9312,9372),
[9450,9472),[10102,10132),[11264,11493),[11499,11503),[11506,11508),[11517,11518),[11520,11558),[11559,11560),
[11565,11566),[11568,11624),[11631,11632),[11648,11671),[11680,11687),[11688,11695),[11696,11703),[11704,11711),
[11712,11719),[11720,11727),[11728,11735),[11736,11743),[11823,11824),[12293,12296),[12321,12330),[12337,12342),
[12344,12349),[12353,12439),[12445,12448),[12449,12539),[12540,12544),[12549,12592),[12593,12687),[12690,12694),
[12704,12736),[12784,12800),[12832,12842),[12872,12880),[12881,12896),[12928,12938),[12977,12992),[13312,19904),
[19968,42125),[42192,42238),[42240,42509),[42512,42540),[42560,42607),[42623,42654),[42656,42736),[42775,42784),
[42786,42889),[42891,42973),[42993,43010),[43011,43014),[43015,43019),[43020,43043),[43056,43062),[43072,43124),
[43138,43188),[43216,43226),[43250,43256),[43259,43260),[43261,43263),[43264,43302),[43312,43335),[43360,43389),
[43396,43443),[43471,43482),[43488,43493),[43494,43519),[43520,43561),[43584,43587),[43588,43596),[43600,43610),
[43616,43639),[43642,43643),[43646,43696),[43697,43698),[43701,43703),[43705,43710),[43712,43713),[43714,43715),
[43739,43742),[43744,43755),[43762,43765),[43777,43783),[43785,43791),[43793,43799),[43808,43815),[43816,43823),
[43824,43867),[43868,43882),[43888,44003),[44016,44026),[44032,55204),[55216,55239),[55243,55292),[63744,64110),
[64112,64218),[64256,64263),[64275,64280),[64285,64286),[64287,64297),[64298,64311),[64312,64317),[64318,64319),
[64320,64322),[64323,64325),[64326,64434),[64467,64830),[64848,64912),[64914,64968),[65008,65020),[65136,65141),
[65142,65277),[65296,65306),[65313,65339),[65345,65371),[65382,65471),[65474,65480),[65482,65488),[65490,65496),
[65498,65501),[65536,65548),[65549,65575),[65576,65595),[65596,65598),[65599,65614),[65616,65630),[65664,65787),
[65799,65844),[65856,65913),[65930,65932),[66176,66205),[66208,66257),[66273,66300),[66304,66340),[66349,66379),
[66384,66422),[66432,66462),[66464,66500),[66504,66512),[66513,66518),[66560,66718),[66720,66730),[66736,66772),
[66776,66812),[66816,66856),[66864,66916),[66928,66939),[66940,66955),[66956,66963),[66964,66966),[66967,66978),
[66979,66994),[66995,67002),[67003,67005),[67008,67060),[67072,67383),[67392,67414),[67424,67432),[67456,67462),
[67463,67505),[67506,67515),[67584,67590),[67592,67593),[67594,67638),[67639,67641),[67644,67645),[67647,67670),
[67672,67703),[67705,67743),[67751,67760),[67808,67827),[67828,67830),[67835,67868),[67872,67898),[67904,67930),
[67968,68024),[68028,68048),[68050,68097),[68112,68116),[68117,68120),[68121,68150),[68160,68169),[68192,68223),
[68224,68256),[68288,68296),[68297,68325),[68331,68336),[68352,68406),[68416,68438),[68440,68467),[68472,68498),
[68521,68528),[68608,68681),[68736,68787),[68800,68851),[68858,68900),[68912,68922),[68928,68966),[68975,68998),
[69216,69247),[69248,69290),[69296,69298),[69314,69320),[69376,69416),[69424,69446),[69457,69461),[69488,69506),
[69552,69580),[69600,69623),[69635,69688),[69714,69744),[69745,69747),[69749,69750),[69763,69808),[69840,69865),
[69872,69882),[69891,69927),[69942,69952),[69956,69957),[69959,69960),[69968,70003),[70006,70007),[70019,70067),
[70081,70085),[70096,70107),[70108,70109),[70113,70133),[70144,70162),[70163,70188),[70207,70209),[70272,70279),
[70280,70281),[70282,70286),[70287,70302),[70303,70313),[70320,70367),[70384,70394),[70405,70413),[70415,70417),
[70419,70441),[70442,70449),[70450,70452),[70453,70458),[70461,70462),[70480,70481),[70493,70498),[70528,70538),
[70539,70540),[70542,70543),[70544,70582),[70583,70584),[70609,70610),[70611,70612),[70656,70709),[70727,70731),
[70736,70746),[70751,70754),[70784,70832),[70852,70854),[70855,70856),[70864,70874),[71040,71087),[71128,71132),
[71168,71216),[71236,71237),[71248,71258),[71296,71339),[71352,71353),[71360,71370),[71376,71396),[71424,71451),
[71472,71484),[71488,71495),[71680,71724),[71840,71923),[71935,71943),[71945,71946),[71948,71956),[71957,71959),
[71960,71984),[71999,72000),[72001,72002),[72016,72026),[72096,72104),[72106,72145),[72161,72162),[72163,72164),
[72192,72193),[72203,72243),[72250,72251),[72272,72273),[72284,72330),[72349,72350),[72368,72441),[72640,72673),
[72688,72698),[72704,72713),[72714,72751),[72768,72769),[72784,72813),[72818,72848),[72960,72967),[72968,72970),
[72971,73009),[73030,73031),[73040,73050),[73056,73062),[73063,73065),[73066,73098),[73112,73113),[73120,73130),
[73136,73180),[73184,73194),[73440,73459),[73474,73475),[73476,73489),[73490,73524),[73552,73562),[73648,73649),
[73664,73685),[73728,74650),[74752,74863),[74880,75076),[77712,77809),[77824,78896),[78913,78919),[78944,82939),
[82944,83527),[90368,90398),[90416,90426),[92160,92729),[92736,92767),[92768,92778),[92784,92863),[92864,92874),
[92880,92910),[92928,92976),[92992,92996),[93008,93018),[93019,93026),[93027,93048),[93053,93072),[93504,93549),
[93552,93562),[93760,93847),[93856,93881),[93883,93908),[93952,94027),[94032,94033),[94099,94112),[94176,94178),
[94179,94180),[94194,94199),[94208,101590),[101631,101663),[101760,101875),[110576,110580),[110581,110588),[110589,110591),
[110592,110883),[110898,110899),[110928,110931),[110933,110934),[110948,110952),[110960,111356),[113664,113771),[113776,113789),
[113792,113801),[113808,113818),[118000,118010),[119488,119508),[119520,119540),[119648,119673),[119808,119893),[119894,119965),
[119966,119968),[119970,119971),[119973,119975),[119977,119981),[119982,119994),[119995,119996),[119997,120004),[120005,120070),
[120071,120075),[120077,120085),[120086,120093),[120094,120122),[120123,120127),[120128,120133),[120134,120135),[120138,120145),
[120146,120486),[120488,120513),[120514,120539),[120540,120571),[120572,120597),[120598,120629),[120630,120655),[120656,120687),
[120688,120713),[120714,120745),[120746,120771),[120772,120780),[120782,120832),[122624,122655),[122661,122667),[122928,122990),
[123136,123181),[123191,123198),[123200,123210),[123214,123215),[123536,123566),[123584,123628),[123632,123642),[124112,124140),
[124144,124154),[124368,124398),[124400,124411),[124608,124639),[124640,124643),[124644,124646),[124647,124654),[124656,124661),
[124670,124672),[124896,124903),[124904,124908),[124909,124911),[124912,124927),[124928,125125),[125127,125136),[125184,125252),
[125259,125260),[125264,125274),[126065,126124),[126125,126128),[126129,126133),[126209,126254),[126255,126270),[126464,126468),
[126469,126496),[126497,126499),[126500,126501),[126503,126504),[126505,126515),[126516,126520),[126521,126522),[126523,126524),
[126530,126531),[126535,126536),[126537,126538),[126539,126540),[126541,126544),[126545,126547),[126548,126549),[126551,126552),
[126553,126554),[126555,126556),[126557,126558),[126559,126560),[126561,126563),[126564,126565),[126567,126571),[126572,126579),
[126580,126584),[126585,126589),[126590,126591),[126592,126602),[126603,126620),[126625,126628),[126629,126634),[126635,126652),
[127232,127245),[130032,130042),[131072,173792),[173824,178206),[178208,183982),[183984,191457),[191472,192094),[194560,195102),
[196608,201547),[201552,210042)}
$letter_number_ranges$::int4multirange;
$function$;

create function private.contact_identifier_characters_valid(p_value text, p_punctuation text)
returns boolean language plpgsql immutable strict set search_path = ''
as $function$
declare character text;
begin
  if p_value = '' then return false; end if;
  foreach character in array pg_catalog.regexp_split_to_array(p_value, '') loop
    if not private.contact_identifier_letter_or_number(character)
      and pg_catalog.strpos(p_punctuation, character) = 0 then return false; end if;
  end loop;
  return true;
end
$function$;

create function private.contact_identifier_host_valid(p_value text)
returns boolean language plpgsql immutable strict set search_path = ''
as $function$
declare label text;
begin
  foreach label in array pg_catalog.string_to_array(p_value, '.') loop
    if not private.contact_identifier_characters_valid(label, '-')
      or not private.contact_identifier_letter_or_number(pg_catalog.left(label, 1))
      or not private.contact_identifier_letter_or_number(pg_catalog.right(label, 1)) then return false; end if;
  end loop;
  return p_value <> '';
end
$function$;

create function private.normalize_email(p_value text)
returns text language plpgsql immutable
set search_path = ''
as $function$
declare
  prepared text := private.prepare_contact_identifier(p_value);
  local_part text;
  domain_part text;
  mailbox text;
begin
  if prepared is null or private.contact_identifier_utf16_length(prepared) > 320 then
    return null;
  end if;
  prepared := private.contact_identifier_lower(prepared);
  if prepared !~ '^[^@]+@[^@]+$' then return null; end if;
  local_part := pg_catalog.split_part(prepared, '@', 1);
  domain_part := pg_catalog.split_part(prepared, '@', 2);
  if not private.contact_identifier_characters_valid(local_part, '!#$%&''*+/=?^_`{|}~.-')
    or pg_catalog.left(local_part, 1) = '.' or pg_catalog.right(local_part, 1) = '.'
    or pg_catalog.strpos(local_part, '..') > 0
    or (pg_catalog.strpos(domain_part, '.') = 0 or not private.contact_identifier_host_valid(domain_part))
  then return null; end if;
  mailbox := pg_catalog.split_part(local_part, '+', 1);
  if mailbox = '' or pg_catalog.right(mailbox, 1) = '.' then return null; end if;
  return mailbox || '@' || domain_part;
end
$function$;

create function private.normalize_linkedin_url(p_value text)
returns text language plpgsql immutable
set search_path = ''
as $function$
declare
  prepared text := private.contact_identifier_lower(private.prepare_contact_identifier(p_value));
  host text;
  segments text[];
  segment text;
  slug text;
  encoded bytea := ''::bytea;
  offset_index integer := 1;
  slash integer;
begin
  if prepared is null then return null; end if;
  if pg_catalog.left(prepared, 7) = 'http://' then prepared := pg_catalog.substr(prepared, 8);
  elsif pg_catalog.left(prepared, 8) = 'https://' then prepared := pg_catalog.substr(prepared, 9);
  elsif prepared ~ '^[a-z][a-z0-9+.-]*:' then return null;
  end if;
  if pg_catalog.left(prepared, 2) = '//' then prepared := pg_catalog.substr(prepared, 3); end if;
  prepared := pg_catalog.split_part(pg_catalog.split_part(prepared, '#', 1), '?', 1);
  slash := pg_catalog.strpos(prepared, '/');
  if slash = 0 then return null; end if;
  host := pg_catalog.left(prepared, slash - 1);
  if host !~ '(^|\.)linkedin\.com$' or not private.contact_identifier_host_valid(host) then return null; end if;
  segments := pg_catalog.array_remove(pg_catalog.string_to_array(pg_catalog.substr(prepared, slash), '/'), '');
  while segments[1] in ('m', 'mwlite') loop segments := segments[2:]; end loop;
  if segments[1] is distinct from 'in' or segments[2] is null then return null; end if;
  segment := segments[2];
  -- Decode each percent octet, retaining literal Unicode as UTF-8 bytes, then
  -- validate the complete byte sequence once. Invalid UTF-8/escapes return null.
  while offset_index <= pg_catalog.length(segment) loop
    if pg_catalog.substr(segment, offset_index, 1) = '%' then
      if pg_catalog.substr(segment, offset_index + 1, 2) !~ '^[0-9a-f]{2}$' then return null; end if;
      encoded := encoded || pg_catalog.decode(pg_catalog.substr(segment, offset_index + 1, 2), 'hex');
      offset_index := offset_index + 3;
    else
      encoded := encoded || pg_catalog.convert_to(pg_catalog.substr(segment, offset_index, 1), 'UTF8');
      offset_index := offset_index + 1;
    end if;
  end loop;
  slug := private.contact_identifier_lower(private.contact_identifier_nfkc(pg_catalog.convert_from(encoded, 'UTF8')));
  if private.contact_identifier_utf16_length(slug) > 200 or not private.contact_identifier_characters_valid(slug, '_-') then return null; end if;
  return 'linkedin.com/in/' || slug;
exception when data_exception then
  return null;
end
$function$;

comment on function private.normalize_email(text) is
  'Shared suppression normal form: NFKC, lowercasing and existing plus-subaddress stripping. Dots stay distinct; invalid representable input returns null.';
comment on function private.normalize_linkedin_url(text) is
  'Shared suppression LinkedIn normal form with strict UTF-8 percent decoding and UTF-16 length parity. Invalid representable input returns null; PostgreSQL itself rejects NUL text.';

create function private.person_contact_identifiers(p_person_id uuid)
returns table(kind text, normalized_value text)
language sql stable set search_path = ''
as $function$
  select distinct identifiers.kind, identifiers.normalized_value
  from (
    select 'linkedin_url'::text as kind, private.normalize_linkedin_url(identifier.raw_value) as normalized_value
    from app.person_identifiers as identifier
    where identifier.person_id = p_person_id and identifier.kind = 'linkedin_url'
    union all
    select 'email'::text, private.normalize_email(contact.value::text)
    from app.contact_methods as contact where contact.person_id = p_person_id and contact.kind = 'email'
  ) as identifiers
  where identifiers.normalized_value is not null;
$function$;

create function private.find_person_suppression(p_company_id uuid, p_person_id uuid)
returns uuid language sql stable set search_path = ''
as $function$
  select suppression.id from app.company_suppressions as suppression
  where suppression.company_id = p_company_id and suppression.is_active
    and (suppression.person_id = p_person_id or exists (
      select 1 from app.company_suppression_identifiers as identifier
      join private.person_contact_identifiers(p_person_id) as actual
        on actual.kind = identifier.kind and actual.normalized_value = identifier.normalized_value
      where identifier.suppression_id = suppression.id
    ))
  order by suppression.created_at, suppression.id limit 1;
$function$;

create function private.find_suppression_person_ids(
  p_company_id uuid, p_person_id uuid, p_normalized_identifiers jsonb
)
returns setof uuid language sql stable set search_path = ''
as $function$
  select person.id from app.people as person
  where exists(select 1 from app.companies as company where company.id = p_company_id)
    and (person.id = p_person_id or exists (
    select 1 from private.person_contact_identifiers(person.id) as actual
    join pg_catalog.jsonb_array_elements(p_normalized_identifiers) as identifier
      on actual.kind = identifier ->> 'kind' and actual.normalized_value = identifier ->> 'normalizedValue'
  ))
  order by person.id;
$function$;

create function private.campaign_publication_request_hash(p_ids uuid[])
returns text language sql immutable set search_path = ''
as $function$
  select pg_catalog.encode(extensions.digest(
    pg_catalog.array_to_json(array(select candidate_id from pg_catalog.unnest(p_ids) as ids(candidate_id) order by candidate_id))::text,
    'sha256'
  ), 'hex');
$function$;

create function private.publication_exclusions_v1_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $function$
declare
  excluded jsonb;
  ids uuid[] := array[]::uuid[];
  candidate_id uuid;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or p_value -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_value -> 'excluded') is distinct from 'array'
    or (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(p_value) as keys(key))
      is distinct from array['excluded', 'schemaVersion']::text[]
  then return false; end if;
  if pg_catalog.jsonb_array_length(p_value -> 'excluded') > 500 then return false; end if;
  for excluded in select value from pg_catalog.jsonb_array_elements(p_value -> 'excluded') loop
    if pg_catalog.jsonb_typeof(excluded) <> 'object'
      or (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(excluded) as keys(key))
        is distinct from array['candidacyId', 'reason']::text[]
      or pg_catalog.jsonb_typeof(excluded -> 'candidacyId') is distinct from 'string'
      or excluded ->> 'candidacyId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or excluded ->> 'reason' not in ('suppressed', 'already_published', 'not_in_ready_pool')
      or pg_catalog.jsonb_typeof(excluded -> 'reason') is distinct from 'string'
    then return false; end if;
    candidate_id := (excluded ->> 'candidacyId')::uuid;
    if candidate_id = any(ids) then return false; end if;
    ids := pg_catalog.array_append(ids, candidate_id);
  end loop;
  return true;
exception when data_exception then return false;
end
$function$;

alter table app.campaign_publication_batches
  add column request_hash text,
  add column excluded_json jsonb not null default '{"schemaVersion":1,"excluded":[]}'::jsonb;

-- Existing rows are synthetic fixtures, not requests to enrich. Their stable
-- selection hash is backfilled without appending members, transitions or outbox.
-- This table is immutable: suspend only its own trigger inside this migration,
-- restore it before committing, and preserve all history already present.
drop trigger campaign_publication_batches_immutable on app.campaign_publication_batches;
update app.campaign_publication_batches as batch
set request_hash = private.campaign_publication_request_hash(array(
  select member.candidacy_id from app.campaign_memberships as member
  where member.publication_batch_id = batch.id order by member.candidacy_id
));
create trigger campaign_publication_batches_immutable
before update or delete on app.campaign_publication_batches
for each row execute function private.reject_immutable_product_row();
alter table app.campaign_publication_batches
  alter column request_hash set not null,
  add constraint campaign_publication_batches_request_hash_check check (request_hash ~ '^[0-9a-f]{64}$'),
  add constraint campaign_publication_batches_exclusions_check check (private.publication_exclusions_v1_valid(excluded_json));
comment on column app.campaign_publication_batches.request_hash is
  'SHA-256 of compact JSON containing the UUID-sorted distinct requested candidacy IDs; derived authoritatively inside the command.';
comment on column app.campaign_publication_batches.excluded_json is
  'Immutable schemaVersion 1 exclusion object with candidacy IDs and closed reason codes only; names are joined only by protected reads.';
comment on constraint campaign_publication_batches_request_hash_check on app.campaign_publication_batches is
  'Canonical lower-case SHA-256 selection checksum.';
comment on constraint campaign_publication_batches_exclusions_check on app.campaign_publication_batches is
  'Closed schema-tagged exclusion snapshot; no unversioned array, duplicate candidacy or personal data field.';

create table app.campaign_batch_dismissals (
  batch_id uuid not null,
  member_id uuid not null,
  dismissed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint campaign_batch_dismissals_pkey primary key (batch_id, member_id),
  constraint campaign_batch_dismissals_batch_id_fkey foreign key (batch_id)
    references app.campaign_publication_batches(id) on delete restrict,
  constraint campaign_batch_dismissals_member_id_fkey foreign key (member_id)
    references app.members(id) on delete restrict
);
comment on table app.campaign_batch_dismissals is
  'Per-Member acknowledgement of a publication summary; immutable batch/history stays readable. No client-facing suppression or provider state.';
alter table app.campaign_batch_dismissals enable row level security;
revoke all privileges on table app.campaign_batch_dismissals
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.campaign_batch_dismissals to provena_backup;
create policy campaign_batch_dismissals_backup_select on app.campaign_batch_dismissals
as permissive for select to provena_backup using (true);



create or replace function private.transition_candidate(
  p_candidacy_id uuid,
  p_to_state app.candidate_pipeline_state,
  p_actor_kind app.actor_kind,
  p_actor_member_id uuid,
  p_actor_person_id uuid,
  p_external_actor_id uuid,
  p_actor_provider_connection_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_reason text,
  p_expected_lock_version bigint,
  p_occurred_at timestamptz,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_metadata_json jsonb
)
returns table (
  outcome text,
  candidacy_id uuid,
  state_event_id uuid,
  from_state app.candidate_pipeline_state,
  to_state app.candidate_pipeline_state,
  sequence_number bigint,
  lock_version bigint,
  occurred_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target app.candidacies%rowtype;
  replay app.candidate_state_events%rowtype;
  normalized_source_type text;
  normalized_reason text;
  next_sequence bigint;
  new_event_id uuid := pg_catalog.gen_random_uuid();
  effective_occurred_at timestamptz :=
    coalesce(p_occurred_at, pg_catalog.transaction_timestamp());
begin
  normalized_source_type := pg_catalog.btrim(coalesce(p_source_type, ''));
  normalized_reason := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');

  if normalized_source_type = '' then
    return query
    select
      'source_required'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  select candidacy_row.*
  into target
  from app.candidacies as candidacy_row
  where candidacy_row.id = p_candidacy_id
  for update;

  if target.id is null then
    return query
    select
      'not_found'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  -- Publication is a membership-owned fact, never a caller's free-form source.
  -- The row already locked above and the membership's composite FKs establish
  -- the exact candidacy/Role/campaign association before either write or replay.
  if p_to_state = 'published'::app.candidate_pipeline_state and (
    normalized_source_type <> 'campaign_membership' or p_source_id is null
    or not exists (
      select 1 from app.campaign_memberships as membership
      join app.campaigns as campaign on campaign.id = membership.campaign_id
      where membership.id = p_source_id and membership.candidacy_id = target.id
        and membership.role_id = target.role_id and campaign.role_id = target.role_id
    )
  ) then
    return query select 'source_conflict'::text, null::uuid, null::uuid,
      null::app.candidate_pipeline_state, null::app.candidate_pipeline_state,
      null::bigint, null::bigint, null::timestamptz;
    return;
  end if;

  -- A retried webhook or replayed job carries the same source. Return the
  -- event it already wrote instead of failing on the unique index, so retries
  -- are safe without the caller tracking what it has already delivered.
  if p_source_id is not null then
    select event_row.*
    into replay
    from app.candidate_state_events as event_row
    where event_row.source_type = normalized_source_type
      and event_row.source_id = p_source_id
      and event_row.to_state = p_to_state;

    if replay.id is not null then
      if replay.candidacy_id <> p_candidacy_id then
        return query
        select
          'source_conflict'::text,
          null::uuid,
          null::uuid,
          null::app.candidate_pipeline_state,
          null::app.candidate_pipeline_state,
          null::bigint,
          null::bigint,
          null::timestamptz;
        return;
      end if;

      return query
      select
        'already_applied'::text,
        target.id,
        replay.id,
        replay.from_state,
        replay.to_state,
        replay.sequence_number,
        target.lock_version,
        replay.occurred_at;
      return;
    end if;
  end if;

  if p_expected_lock_version is not null
    and target.lock_version <> p_expected_lock_version then
    return query
    select
      'conflict'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  if not private.candidate_transition_is_legal(
    target.current_pipeline_state,
    p_to_state
  ) then
    return query
    select
      'illegal_transition'::text,
      target.id,
      null::uuid,
      target.current_pipeline_state,
      p_to_state,
      null::bigint,
      target.lock_version,
      null::timestamptz;
    return;
  end if;

  if p_to_state in (
    'cpl_rejected'::app.candidate_pipeline_state,
    'client_passed'::app.candidate_pipeline_state
  ) and normalized_reason is null then
    return query
    select
      'reason_required'::text,
      target.id,
      null::uuid,
      target.current_pipeline_state,
      p_to_state,
      null::bigint,
      target.lock_version,
      null::timestamptz;
    return;
  end if;

  select coalesce(pg_catalog.max(event_row.sequence_number), 0) + 1
  into next_sequence
  from app.candidate_state_events as event_row
  where event_row.candidacy_id = p_candidacy_id;

  insert into app.candidate_state_events (
    id,
    candidacy_id,
    sequence_number,
    role_id,
    company_id,
    from_state,
    to_state,
    actor_kind,
    actor_member_id,
    actor_person_id,
    external_actor_id,
    actor_provider_connection_id,
    source_type,
    source_id,
    reason,
    correlation_id,
    causation_id,
    occurred_at,
    metadata_json
  )
  select
    new_event_id,
    target.id,
    next_sequence,
    target.role_id,
    role_row.company_id,
    target.current_pipeline_state,
    p_to_state,
    p_actor_kind,
    p_actor_member_id,
    p_actor_person_id,
    p_external_actor_id,
    p_actor_provider_connection_id,
    normalized_source_type,
    p_source_id,
    normalized_reason,
    p_correlation_id,
    p_causation_id,
    effective_occurred_at,
    p_metadata_json
  from app.roles as role_row
  where role_row.id = target.role_id;

  update app.candidacies as candidacy_row
  set
    current_pipeline_state = p_to_state,
    current_state_event_id = new_event_id,
    lock_version = candidacy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where candidacy_row.id = target.id
  returning candidacy_row.lock_version into target.lock_version;

  return query
  select
    'transitioned'::text,
    target.id,
    new_event_id,
    target.current_pipeline_state,
    p_to_state,
    next_sequence,
    target.lock_version,
    effective_occurred_at;
end
$function$;

create function private.publish_campaign_members(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_candidacy_ids uuid[], p_idempotency_key text, p_correlation_id uuid
)
returns table(outcome text, batch_id uuid, published_count integer,
  excluded_json jsonb, campaign_version_id uuid)
language plpgsql security definer set search_path = ''
as $function$
declare
  company_id_value uuid;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  campaign_record app.campaigns%rowtype;
  replay app.campaign_publication_batches%rowtype;
  requested_ids uuid[];
  people_ids uuid[];
  locked_people_ids uuid[];
  request_hash_value text;
  exclusions jsonb := '[]'::jsonb;
  decisions jsonb := '[]'::jsonb;
  eligible_ids uuid[] := array[]::uuid[];
  candidate record;
  subject record;
  decision jsonb;
  suppression_id_value uuid;
  reason_value text;
  batch_id_value uuid;
  membership_id_value uuid;
  event_id_value uuid;
  transition_outcome text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  perform 1 from app.members as actor
  where actor.id = p_actor_member_id and actor.auth_user_id = p_actor_auth_user_id
    and actor.status = 'active'::app.member_status for share;
  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, null::jsonb, null::uuid;
    return;
  end if;
  if p_candidacy_ids is null or pg_catalog.cardinality(p_candidacy_ids) not between 1 and 500
    or pg_catalog.array_ndims(p_candidacy_ids) <> 1
    or pg_catalog.array_position(p_candidacy_ids, null) is not null
    or (select pg_catalog.count(distinct id) from pg_catalog.unnest(p_candidacy_ids) as ids(id))
      <> pg_catalog.cardinality(p_candidacy_ids)
    or nullif(pg_catalog.btrim(p_idempotency_key), '') is null
    or pg_catalog.length(p_idempotency_key) > 200 or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::jsonb, null::uuid;
    return;
  end if;
  requested_ids := array(select id from pg_catalog.unnest(p_candidacy_ids) as ids(id) order by id);
  request_hash_value := private.campaign_publication_request_hash(requested_ids);

  -- Discovery is identity-only. All eligibility and replay reads follow locks.
  select role.company_id into company_id_value from app.roles as role where role.id = p_role_id;
  select company.* into company_record from app.companies as company
    where company.id = company_id_value for share;
  select role.* into role_record from app.roles as role where role.id = p_role_id for share;
  if role_record.company_id is distinct from company_id_value then
    raise exception using errcode = '40001', message = 'publication root identity changed';
  end if;
  select brain.* into brain_record from app.role_brains as brain where brain.role_id = p_role_id for share;
  select campaign.* into campaign_record from app.campaigns as campaign
    where campaign.role_id = p_role_id for no key update;
  select batch.* into replay from app.campaign_publication_batches as batch
    where batch.campaign_id = campaign_record.id and batch.idempotency_key = p_idempotency_key;
  if replay.id is not null then
    if replay.request_hash is distinct from request_hash_value then
      return query select 'idempotency_conflict'::text, null::uuid, null::integer, null::jsonb, null::uuid;
    else
      return query select 'replayed'::text, replay.id,
        (select pg_catalog.count(*)::integer from app.campaign_memberships as membership
          where membership.publication_batch_id = replay.id), replay.excluded_json, replay.campaign_version_id;
    end if;
    return;
  end if;
  if role_record.id is null or role_record.status = 'archived'::app.role_status
    or company_record.status is distinct from 'active'::app.company_status then
    return query select 'role_not_found'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if campaign_record.status = 'archived'::app.campaign_status then
    return query select 'campaign_archived'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if brain_record.current_version_id is null or brain_record.latest_approved_version_id is null
    or brain_record.latest_approved_version_id <> brain_record.current_version_id then
    return query select 'role_brain_not_approved'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if campaign_record.current_version_id is null or campaign_record.client_reviewed_version_id is null
    or campaign_record.client_reviewed_version_id <> campaign_record.current_version_id then
    return query select 'client_review_required'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  if (select pg_catalog.count(*) from app.candidacies as candidacy
      where candidacy.id = any(requested_ids) and candidacy.role_id = p_role_id) <> pg_catalog.cardinality(requested_ids) then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end if;
  people_ids := array(select distinct candidacy.person_id from app.candidacies as candidacy
    where candidacy.id = any(requested_ids) order by candidacy.person_id);
  perform 1 from app.people as person where person.id = any(people_ids) order by person.id for no key update;

  -- A failed helper rolls back even safety-subject insertion before returning a
  -- controlled failure. Required transition or durable-write failures below are
  -- intentionally outside this savepoint and abort the entire transaction.
  begin
    for subject in
      select 'person'::text as kind, person_id::text as key from pg_catalog.unnest(people_ids) as people(person_id)
      union
      select identifier.kind, identifier.normalized_value from pg_catalog.unnest(people_ids) as people(person_id)
        cross join lateral private.person_contact_identifiers(person_id) as identifier
      order by kind, key
    loop
      insert into app.contact_safety_subjects(company_id, subject_kind, subject_key)
      values(company_id_value, subject.kind, subject.key)
      on conflict(company_id, subject_kind, subject_key) do nothing;
      perform 1 from app.contact_safety_subjects as safety
      where safety.company_id = company_id_value and safety.subject_kind = subject.kind and safety.subject_key = subject.key
      for update;
    end loop;
    perform 1 from app.candidacies as candidacy where candidacy.id = any(requested_ids)
      order by candidacy.id for update;
    locked_people_ids := array(select distinct candidacy.person_id from app.candidacies as candidacy
      where candidacy.id = any(requested_ids) and candidacy.role_id = p_role_id order by candidacy.person_id);
    if people_ids is distinct from locked_people_ids or
      (select pg_catalog.count(*) from app.candidacies as candidacy where candidacy.id = any(requested_ids)
        and candidacy.role_id = p_role_id) <> pg_catalog.cardinality(requested_ids) then
      raise exception using errcode = '40001', message = 'publication person identity changed';
    end if;
    for candidate in select candidacy.* from app.candidacies as candidacy
      where candidacy.id = any(requested_ids) order by candidacy.id
    loop
      suppression_id_value := private.find_person_suppression(company_id_value, candidate.person_id);
      reason_value := case
        when suppression_id_value is not null then 'suppressed'
        when exists(select 1 from app.campaign_memberships as membership
          where membership.campaign_id = campaign_record.id and membership.candidacy_id = candidate.id) then 'already_published'
        when candidate.current_pipeline_state <> 'cpl_approved'::app.candidate_pipeline_state then 'not_in_ready_pool'
        else null end;
      if reason_value is null then eligible_ids := pg_catalog.array_append(eligible_ids, candidate.id);
      else exclusions := exclusions || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'candidacyId', candidate.id, 'reason', reason_value)); end if;
      decisions := decisions || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'candidacyId', candidate.id, 'personId', candidate.person_id, 'suppressionId', suppression_id_value,
        'hashes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', identifier.kind, 'sha256', pg_catalog.encode(extensions.digest(identifier.normalized_value, 'sha256'), 'hex'))
          order by identifier.kind, identifier.normalized_value)
          from private.person_contact_identifiers(candidate.person_id) as identifier), '[]'::jsonb)));
    end loop;
  exception
    when serialization_failure or deadlock_detected then raise;
    when others then
      return query select 'check_unavailable'::text, null::uuid, null::integer, null::jsonb, null::uuid; return;
  end;

  exclusions := pg_catalog.jsonb_build_object('schemaVersion', 1, 'excluded', exclusions);
  if pg_catalog.cardinality(eligible_ids) > 0 then
    batch_id_value := pg_catalog.gen_random_uuid();
    insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
      published_by_member_id, idempotency_key, confirmed_at, request_hash, excluded_json)
    values(batch_id_value, campaign_record.id, campaign_record.current_version_id,
      p_actor_member_id, p_idempotency_key, now_value, request_hash_value, exclusions);
    for candidate in select candidacy.* from app.candidacies as candidacy
      where candidacy.id = any(eligible_ids) order by candidacy.id
    loop
      membership_id_value := pg_catalog.gen_random_uuid();
      insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
        candidacy_id, role_id, person_id, status, published_at)
      values(membership_id_value, campaign_record.id, campaign_record.current_version_id, batch_id_value,
        candidate.id, p_role_id, candidate.person_id, 'pending_enrichment'::app.campaign_member_status, now_value);
      select transitioned.outcome into transition_outcome from private.transition_candidate(
        candidate.id, 'published'::app.candidate_pipeline_state, 'member'::app.actor_kind,
        p_actor_member_id, null, null, null, 'campaign_membership', membership_id_value, null,
        null, now_value, p_correlation_id, null, '{}'::jsonb) as transitioned;
      if transition_outcome is distinct from 'transitioned' then
        raise exception using errcode = '23514', message = 'publication transition refused';
      end if;
    end loop;
  end if;
  for decision in select value from pg_catalog.jsonb_array_elements(decisions) loop
    insert into app.contact_safety_checks(company_id, person_id, candidacy_id, role_id,
      phase, matched_suppression_id, outcome, checked_identifier_hashes_json, checked_at, correlation_id)
    values(company_id_value, (decision ->> 'personId')::uuid, (decision ->> 'candidacyId')::uuid, p_role_id,
      'publish', (decision ->> 'suppressionId')::uuid,
      case when decision ->> 'suppressionId' is null then 'allowed' else 'blocked' end,
      decision -> 'hashes', now_value, p_correlation_id);
  end loop;
  if batch_id_value is not null then
    event_id_value := pg_catalog.gen_random_uuid();
    insert into app.outbox_events(id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values(event_id_value, 'campaign_publication_batch', batch_id_value, 'provena/publication.enrich.requested.v1',
      pg_catalog.jsonb_build_object('schemaVersion', 1, 'outboxEventId', event_id_value,
        'companyId', company_id_value, 'roleId', p_role_id, 'candidacyId', null,
        'correlationId', p_correlation_id, 'causationId', null, 'recordId', batch_id_value),
      1, 'publication.enrich.requested.v1:' || batch_id_value::text, p_correlation_id);
  end if;
  insert into app.audit_events(action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, after_json, occurred_at)
  values(case when batch_id_value is null then 'campaign.publish_refused' else 'campaign.members_published' end,
    'campaign', campaign_record.id, 'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('batchId', batch_id_value, 'publishedCount', pg_catalog.cardinality(eligible_ids),
      'excluded', exclusions), now_value);
  return query select case when batch_id_value is null then 'nothing_published' else 'published' end,
    batch_id_value, pg_catalog.cardinality(eligible_ids), exclusions,
    case when batch_id_value is null then null::uuid else campaign_record.current_version_id end;
end
$function$;

-- Replace the M1 body with normalized all-Person resolution. The strong Company
-- root is acquired before discovery, including when no safety subject exists.
create or replace function private.apply_company_suppression(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid,
  p_display_name text, p_reason text, p_source_type text, p_identifiers jsonb,
  p_occurred_at timestamptz, p_correlation_id uuid
)
returns table(outcome text, suppression_id uuid,
  stopped_sequence_member_count integer, queued_provider_stop_count integer)
language plpgsql security definer set search_path = ''
as $function$
declare
  identifier jsonb;
  normalized text;
  target_id uuid;
  matched_ids uuid[];
  known_person_id uuid;
  people_ids uuid[];
  refreshed_people_ids uuid[];
  effective_identifiers jsonb;
  subject record;
  aggregate_record record;
  was_revoked boolean := false;
  added_count integer := 0;
  stopped_members integer := 0;
  stopped_enrolments integer := 0;
  result_outcome text;
  event_action text;
begin
  perform 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status for share;
  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, null::integer; return;
  end if;
  perform 1 from app.companies as company where company.id = p_company_id for no key update;
  if not found then
    return query select 'company_not_found'::text, null::uuid, null::integer, null::integer; return;
  end if;
  if p_identifiers is null or pg_catalog.jsonb_typeof(p_identifiers) <> 'array'
    or pg_catalog.jsonb_array_length(p_identifiers) = 0
    or p_correlation_id is null or p_occurred_at is null
    or p_reason not in ('client_dnc', 'manual', 'unsubscribe', 'not_interested', 'bounce', 'other')
    or p_reason is null or nullif(pg_catalog.btrim(p_source_type), '') is null then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::integer; return;
  end if;
  for identifier in select value from pg_catalog.jsonb_array_elements(p_identifiers) loop
    normalized := case identifier ->> 'kind'
      when 'email' then private.normalize_email(identifier ->> 'rawValue')
      when 'linkedin_url' then private.normalize_linkedin_url(identifier ->> 'rawValue') else null end;
    if normalized is null or normalized is distinct from identifier ->> 'normalizedValue' then
      return query select 'invalid_request'::text, null::uuid, null::integer, null::integer; return;
    end if;
  end loop;
  matched_ids := array(select distinct existing.suppression_id
    from app.company_suppression_identifiers as existing
    join pg_catalog.jsonb_array_elements(p_identifiers) as supplied
      on existing.kind = supplied ->> 'kind' and existing.normalized_value = supplied ->> 'normalizedValue'
    where existing.company_id = p_company_id order by existing.suppression_id);
  target_id := matched_ids[1];
  select suppression.person_id into known_person_id from app.company_suppressions as suppression where suppression.id = target_id;
  select coalesce(pg_catalog.jsonb_agg(keys.identifier), '[]'::jsonb) into effective_identifiers from (
    select pg_catalog.jsonb_build_object('kind', entry ->> 'kind', 'normalizedValue', entry ->> 'normalizedValue') as identifier
      from pg_catalog.jsonb_array_elements(p_identifiers) as entry
    union
    select pg_catalog.jsonb_build_object('kind', existing.kind, 'normalizedValue', existing.normalized_value)
      from app.company_suppression_identifiers as existing where existing.suppression_id = any(matched_ids)
  ) as keys;
  people_ids := array(
    select id from private.find_suppression_person_ids(p_company_id, known_person_id, effective_identifiers) as people(id)
    union select suppression.person_id from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) and suppression.person_id is not null
    order by id
  );
  perform 1 from app.people as person where person.id = any(people_ids) order by person.id for no key update;
  refreshed_people_ids := array(
    select id from private.find_suppression_person_ids(p_company_id, known_person_id, effective_identifiers) as people(id)
    union select suppression.person_id from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) and suppression.person_id is not null
    order by id
  );
  if people_ids is distinct from refreshed_people_ids then
    raise exception using errcode = '40001', message = 'suppression person identity changed';
  end if;
  for subject in
    select 'person'::text as kind, id::text as key from pg_catalog.unnest(people_ids) as people(id)
    union
    select entry ->> 'kind', entry ->> 'normalizedValue' from pg_catalog.jsonb_array_elements(effective_identifiers) as entry
    order by kind, key
  loop
    insert into app.contact_safety_subjects(company_id, subject_kind, subject_key)
    values(p_company_id, subject.kind, subject.key) on conflict(company_id, subject_kind, subject_key) do nothing;
    perform 1 from app.contact_safety_subjects as safety where safety.company_id = p_company_id
      and safety.subject_kind = subject.kind and safety.subject_key = subject.key for update;
  end loop;
  -- Global Person locks serialize address invalidation; descendants are sorted
  -- before any updates. No Company/Role/campaign lock is acquired down here.
  perform 1 from app.candidacies as candidacy where exists(select 1 from app.roles as role where role.id = candidacy.role_id and role.company_id = p_company_id)
    and candidacy.person_id = any(people_ids) order by candidacy.id for update;
  perform 1 from app.contact_methods as contact where contact.person_id = any(people_ids) order by contact.id for update;
  perform 1 from app.campaign_memberships as membership where membership.person_id = any(people_ids)
    order by membership.id for update;
  perform 1 from app.sequence_enrollments as enrollment where enrollment.person_id = any(people_ids)
    order by enrollment.id for update;
  if target_id is null then
    target_id := pg_catalog.gen_random_uuid();
    insert into app.company_suppressions(id, company_id, display_name, reason, source_type,
      created_by_actor_kind, created_by_member_id)
    values(target_id, p_company_id, p_display_name, p_reason, p_source_type, 'member'::app.actor_kind, p_actor_member_id);
    result_outcome := 'created'; event_action := 'added';
  else
    for aggregate_record in select suppression.* from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) order by suppression.id for update
    loop
      if not aggregate_record.is_active then
        was_revoked := true;
        update app.company_suppressions as suppression set is_active = true, revoked_at = null, revoked_by_member_id = null
          where suppression.id = aggregate_record.id;
        if aggregate_record.id <> target_id then
          insert into app.suppression_events(suppression_id, action, reason, actor_kind, actor_member_id, occurred_at, correlation_id)
          values(aggregate_record.id, 'reactivated', p_reason, 'member'::app.actor_kind, p_actor_member_id, p_occurred_at, p_correlation_id);
        end if;
      end if;
    end loop;
    result_outcome := case when was_revoked then 'reactivated' else 'already_suppressed' end;
    event_action := case when was_revoked then 'reactivated' else 'identifier_added' end;
  end if;
  for identifier in select value from pg_catalog.jsonb_array_elements(p_identifiers)
    order by value ->> 'kind', value ->> 'normalizedValue'
  loop
    insert into app.company_suppression_identifiers(suppression_id, company_id, kind, raw_value, normalized_value)
    values(target_id, p_company_id, identifier ->> 'kind', identifier ->> 'rawValue', identifier ->> 'normalizedValue')
    on conflict(company_id, kind, normalized_value) do nothing;
    if found then added_count := added_count + 1; end if;
  end loop;
  if result_outcome = 'already_suppressed' and added_count > 0 then result_outcome := 'identifiers_added'; end if;
  -- An optional aggregate Person is an optimization, never the complete set.
  -- Do not attach an arbitrary first Person when an identifier matches several.
  if pg_catalog.cardinality(people_ids) = 1 and known_person_id is null
    and not exists(select 1 from app.company_suppressions as suppression
      where suppression.company_id = p_company_id and suppression.person_id = people_ids[1]) then
    update app.company_suppressions as suppression set person_id = people_ids[1] where suppression.id = target_id;
  end if;
  insert into app.suppression_events(suppression_id, action, reason, actor_kind, actor_member_id, occurred_at, correlation_id)
  values(target_id, event_action, p_reason, 'member'::app.actor_kind, p_actor_member_id, p_occurred_at, p_correlation_id);
  update app.campaign_memberships as membership set status = 'blocked'::app.campaign_member_status, blocked_reason = 'suppressed'
    where membership.person_id = any(people_ids)
      and membership.status in ('pending_enrichment', 'email_eligible', 'linkedin_only', 'enrolled')
      and exists(select 1 from app.campaigns as campaign join app.roles as role on role.id = campaign.role_id
        where campaign.id = membership.campaign_id and role.company_id = p_company_id);
  get diagnostics stopped_members = row_count;
  -- Existing dormant sequence behavior is retained. M11 owns the final scoped
  -- enrollment/provider-stop cascade before any Sending consumer is exposed.
  update app.sequence_enrollments as enrollment set status = 'stopping'::app.sequence_status
    where enrollment.person_id = any(people_ids) and enrollment.status in ('pending', 'active', 'paused');
  get diagnostics stopped_enrolments = row_count;
  return query select result_outcome, target_id, stopped_members + stopped_enrolments, 0;
end
$function$;

create function private.load_ready_pool(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table(outcome text, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare company_id_value uuid;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb; return;
  end if;
  select role.company_id into company_id_value from app.roles as role
    join app.companies as company on company.id = role.company_id where role.id = p_role_id;
  if not found then return query select 'role_not_found'::text, null::jsonb; return; end if;
  -- A sentinel distinguishes an empty authorized pool from a missing Role.
  return query select 'loaded'::text, null::jsonb;
  return query
    select 'loaded'::text, pg_catalog.jsonb_build_object(
      'candidacyId', candidacy.id, 'personId', person.id, 'fullName', person.full_name,
      'currentTitle', person.current_title, 'currentCompanyName', person.current_company_name,
      'currentTier', candidacy.current_tier, 'currentRankingReason', candidacy.current_ranking_reason,
      'updatedAt', candidacy.updated_at, 'otherRoleTitle', other_role.title,
      'suppression', case when suppression.id is null then null else pg_catalog.jsonb_build_object(
        'id', suppression.id, 'reason', suppression.reason, 'addedByName', suppressor.display_name,
        'addedAt', suppression.created_at) end)
    from app.candidacies as candidacy join app.people as person on person.id = candidacy.person_id
    left join app.company_suppressions as suppression
      on suppression.id = private.find_person_suppression(company_id_value, person.id)
    left join app.members as suppressor on suppressor.id = suppression.created_by_member_id
    left join lateral (
      select role.title from app.campaign_memberships as membership
      join app.roles as role on role.id = membership.role_id
      where membership.person_id = person.id and role.company_id = company_id_value and role.id <> p_role_id
      order by membership.published_at desc, membership.id desc limit 1
    ) as other_role on true
    where candidacy.role_id = p_role_id
      and candidacy.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
    order by candidacy.current_tier nulls last, candidacy.updated_at desc, candidacy.id;
end
$function$;

create function private.campaign_member_status_counts(p_campaign_id uuid, p_batch_id uuid)
returns jsonb language sql stable set search_path = ''
as $function$
  select pg_catalog.jsonb_object_agg(status::text, count_value) from (
    select statuses.status, pg_catalog.count(membership.id)::integer as count_value
    from pg_catalog.unnest(pg_catalog.enum_range(null::app.campaign_member_status)) as statuses(status)
    left join app.campaign_memberships as membership on membership.status = statuses.status
      and membership.campaign_id = p_campaign_id
      and (p_batch_id is null or membership.publication_batch_id = p_batch_id)
    group by statuses.status
  ) as counts;
$function$;

create function private.load_campaign_members(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_offset integer, p_limit integer
)
returns table(outcome text, row_json jsonb, summary_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  company_id_value uuid;
  archived boolean;
  campaign_id_value uuid;
  campaign_status_value app.campaign_status;
  total integer;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb; return;
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'invalid publication page';
  end if;
  select role.company_id, role.status = 'archived'::app.role_status into company_id_value, archived
    from app.roles as role join app.companies as company on company.id = role.company_id where role.id = p_role_id;
  if not found then return query select 'role_not_found'::text, null::jsonb, null::jsonb; return; end if;
  select campaign.id, campaign.status into campaign_id_value, campaign_status_value
    from app.campaigns as campaign where campaign.role_id = p_role_id;
  select pg_catalog.count(*)::integer into total from app.campaign_memberships as membership
    where membership.campaign_id = campaign_id_value;
  return query select 'loaded'::text, null::jsonb, pg_catalog.jsonb_build_object(
    'companyId', company_id_value, 'roleId', p_role_id, 'campaignId', campaign_id_value,
    'campaignStatus', campaign_status_value, 'roleArchived', archived,
    'statusCounts', private.campaign_member_status_counts(campaign_id_value, null),
    'totalMembers', total, 'offset', p_offset, 'limit', p_limit,
    'pageCount', (total + p_limit - 1) / p_limit,
    -- Internal full-scope operands contain IDs/state only. The adapter joins
    -- sibling refinements here, never derives whole-Role buckets from one page.
    'members', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'membershipId', membership.id, 'status', membership.status, 'blockedReason', membership.blocked_reason)
      order by membership.id) from app.campaign_memberships as membership
      where membership.campaign_id = campaign_id_value), '[]'::jsonb));
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'membershipId', membership.id, 'candidacyId', membership.candidacy_id, 'personId', person.id,
    'fullName', person.full_name, 'currentTitle', person.current_title, 'currentCompanyName', person.current_company_name,
    'status', membership.status, 'blockedReason', membership.blocked_reason,
    'publishedAt', membership.published_at, 'enrichmentCompletedAt', membership.enrichment_completed_at,
    'linkedinOnlyAt', membership.linkedin_only_at, 'batchId', batch.id, 'batchConfirmedAt', batch.confirmed_at,
    'exportedAt', null, 'otherRoleTitle', other_role.title), null::jsonb
    from app.campaign_memberships as membership join app.people as person on person.id = membership.person_id
    join app.campaign_publication_batches as batch on batch.id = membership.publication_batch_id
    left join lateral (
      select role.title from app.campaign_memberships as other_membership
      join app.roles as role on role.id = other_membership.role_id
      where other_membership.person_id = person.id and role.company_id = company_id_value and role.id <> p_role_id
      order by other_membership.published_at desc, other_membership.id desc limit 1
    ) as other_role on true
    where membership.campaign_id = campaign_id_value
    -- D16 ordering belongs before pagination. M2 has only persisted base
    -- statuses: failed/queued/export refinements must be integrated globally
    -- when their owning reads arrive, never guessed or sorted on one page.
    order by batch.confirmed_at desc, batch.id desc,
      case membership.status
        when 'blocked' then 0
        when 'pending_enrichment' then 1
        when 'linkedin_only' then 2
        when 'email_eligible' then 3
        when 'enrolled' then 4
        when 'completed' then 5
      end,
      pg_catalog.lower(pg_catalog.btrim(person.full_name) collate pg_catalog."unicode") collate pg_catalog."C",
      membership.id
    offset p_offset limit p_limit;
end
$function$;

create function private.load_campaign_publication_batches(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table(outcome text, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare campaign_id_value uuid;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb; return;
  end if;
  if not exists(select 1 from app.roles as role join app.companies as company on company.id = role.company_id
    where role.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb; return;
  end if;
  select campaign.id into campaign_id_value from app.campaigns as campaign where campaign.role_id = p_role_id;
  return query select 'loaded'::text, null::jsonb;
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'batchId', batch.id, 'confirmedAt', batch.confirmed_at, 'publishedByName', publisher.display_name,
    'publishedCount', (select pg_catalog.count(*) from app.campaign_memberships as membership where membership.publication_batch_id = batch.id),
    'exclusions', batch.excluded_json, 'excludedNames', coalesce((select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('candidacyId', excluded ->> 'candidacyId', 'fullName', person.full_name)
      order by excluded ->> 'candidacyId')
      from pg_catalog.jsonb_array_elements(batch.excluded_json -> 'excluded') as excluded
      left join app.candidacies as candidacy on candidacy.id = (excluded ->> 'candidacyId')::uuid and candidacy.role_id = p_role_id
      left join app.people as person on person.id = candidacy.person_id), '[]'::jsonb),
    'statusCounts', private.campaign_member_status_counts(campaign_id_value, batch.id),
    'dismissed', exists(select 1 from app.campaign_batch_dismissals as dismissal
      where dismissal.batch_id = batch.id and dismissal.member_id = p_actor_member_id))
    from app.campaign_publication_batches as batch left join app.members as publisher on publisher.id = batch.published_by_member_id
    where batch.campaign_id = campaign_id_value order by batch.confirmed_at desc, batch.id desc;
end
$function$;

create function private.dismiss_publication_batch_summary(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_batch_id uuid)
returns text language plpgsql security definer set search_path = ''
as $function$
begin
  perform 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status for share;
  if not found then return 'actor_forbidden'; end if;
  if not exists(select 1 from app.campaign_publication_batches as batch
    join app.campaigns as campaign on campaign.id = batch.campaign_id
    join app.roles as role on role.id = campaign.role_id
    join app.companies as company on company.id = role.company_id where batch.id = p_batch_id) then
    return 'not_found';
  end if;
  insert into app.campaign_batch_dismissals(batch_id, member_id) values(p_batch_id, p_actor_member_id)
    on conflict(batch_id, member_id) do nothing;
  if found then return 'dismissed'; end if;
  return 'already_dismissed';
end
$function$;

create index campaign_batch_dismissals_member_id_idx on app.campaign_batch_dismissals(member_id);

comment on function private.contact_identifier_utf16_length(text) is 'Counts UTF-16 code units for parity with the existing domain normalizer limits.';

comment on function private.prepare_contact_identifier(text) is 'Shared bounded NFKC and whitespace/control preparation; internal only.';

comment on function private.person_contact_identifiers(uuid) is 'Canonical current raw Person identifiers, deduplicated; invalid values are omitted without rewriting history.';

comment on function private.find_person_suppression(uuid, uuid) is 'Company-scoped active suppression from canonical Person identifiers or an exact known Person.';

comment on function private.find_suppression_person_ids(uuid, uuid, jsonb) is 'All globally matched Persons from the effective Company suppression identifiers; the caller scopes its cascade to the Company.';

comment on function private.campaign_publication_request_hash(uuid[]) is 'Deterministic SHA-256 of compact JSON UUID-sorted selection, independently derived by the protected command.';

comment on function private.publication_exclusions_v1_valid(jsonb) is 'Exact exclusions schemaVersion 1 with unique canonical candidacy UUIDs and closed reason codes.';

comment on function private.campaign_member_status_counts(uuid, uuid) is 'Whole-campaign or immutable-batch current membership status counts, including zero counts.';

comment on function private.publish_campaign_members(uuid, uuid, uuid, uuid[], text, uuid) is 'Active-Member atomic publication and exact selection replay; appends IDs-only enrichment intent but has no provider or public web entry point.';

comment on function private.load_ready_pool(uuid, uuid, uuid) is 'Active-Member Role-scoped Ready pool with normalized suppression observations; read-only snapshot compatible.';

comment on function private.load_campaign_members(uuid, uuid, uuid, integer, integer) is 'Active-Member scoped history ordered globally by newest batch, persisted status severity, case-insensitive name and stable ID before pagination; independent whole-Role summary operands and archived history remain readable. Future facet refinements require global ordering integration.';

comment on function private.load_campaign_publication_batches(uuid, uuid, uuid) is 'Active-Member scoped immutable publication summaries with current counts and per-Member dismissal; read-only snapshot compatible.';

comment on function private.dismiss_publication_batch_summary(uuid, uuid, uuid) is 'Active-Member idempotent acknowledgement; changes neither publication history nor another Member acknowledgement.';

comment on function private.apply_company_suppression(uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid) is 'Active-Member Company suppression; canonical all-Person resolution and Company/Person/safety/descendant lock order preserve publication safety.';

revoke all privileges on function private.contact_identifier_utf16_length(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.prepare_contact_identifier(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.person_contact_identifiers(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.find_person_suppression(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.find_suppression_person_ids(uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.campaign_publication_request_hash(uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.publication_exclusions_v1_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.campaign_member_status_counts(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.contact_identifier_nfkc(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.contact_identifier_lower(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.contact_identifier_cased(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.contact_identifier_case_ignorable(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.contact_identifier_letter_or_number(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.contact_identifier_characters_valid(text, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.contact_identifier_host_valid(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.normalize_email(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.normalize_linkedin_url(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.publish_campaign_members(uuid, uuid, uuid, uuid[], text, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.publish_campaign_members(uuid, uuid, uuid, uuid[], text, uuid) to provena_web;

revoke all privileges on function private.load_ready_pool(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_ready_pool(uuid, uuid, uuid) to provena_web;

revoke all privileges on function private.load_campaign_members(uuid, uuid, uuid, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_campaign_members(uuid, uuid, uuid, integer, integer) to provena_web;

revoke all privileges on function private.load_campaign_publication_batches(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_campaign_publication_batches(uuid, uuid, uuid) to provena_web;

revoke all privileges on function private.dismiss_publication_batch_summary(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.dismiss_publication_batch_summary(uuid, uuid, uuid) to provena_web;

revoke all privileges on function private.apply_company_suppression(uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.apply_company_suppression(uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid) to provena_web;

-- This preparation has no runtime consumer; minima remain at the real deployed contracts.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20260907023923', '20260904200000', null);

reset search_path;
reset role;
commit;
