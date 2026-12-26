import type { PassId, Resort, WindExposure } from '@/types';

export const COUNTRY_NAMES: Readonly<Record<string, string>> = {
  US: 'United States',
  CA: 'Canada',
  FR: 'France',
  CH: 'Switzerland',
  AT: 'Austria',
  IT: 'Italy',
  NO: 'Norway',
  SE: 'Sweden',
  JP: 'Japan',
  NZ: 'New Zealand',
  CL: 'Chile',
  AR: 'Argentina',
};

type Mountain = [
  id: string,
  name: string,
  range: string,
  lat: number,
  lon: number,
  baseM: number,
  summitM: number,
  passes: PassId[],
  windExposure: WindExposure,
  snotelTriplet?: string,
];

// Keep shared geography together. The mid-mountain forecast band is halfway up
// the skiable vertical, independent of where a resort puts its mid-station.
function resortsIn(country: string, region: string, timezone: string, mountains: Mountain[]): Resort[] {
  return mountains.map(([id, name, range, lat, lon, base, summit, passes, windExposure, snotelTriplet]) => ({
    id,
    name,
    country,
    region,
    range,
    lat,
    lon,
    timezone,
    elevationM: { base, mid: Math.round((base + summit) / 2), summit },
    passes,
    windExposure,
    ...(snotelTriplet && { snotelTriplet }),
  }));
}

// Each point represents ski terrain or its base area. Station comments identify
// the nearby USDA snow-depth sensor, which can be shared across ski areas.
export const RESORTS: readonly Resort[] = [
  ...resortsIn('US', 'Utah', 'America/Denver', [
    ['alta', 'Alta', 'Wasatch', 40.5884, -111.6386, 2600, 3216, ['ikon', 'mountain-collective'], 'medium', '1308:UT:SNTL'], // Atwater
    ['snowbird', 'Snowbird', 'Wasatch', 40.5811, -111.6578, 2365, 3353, ['ikon', 'mountain-collective'], 'high', '766:UT:SNTL'], // Snowbird
    ['brighton', 'Brighton', 'Wasatch', 40.5981, -111.5832, 2669, 3200, ['ikon'], 'medium', '366:UT:SNTL'], // Brighton
    ['solitude', 'Solitude', 'Wasatch', 40.6198, -111.5919, 2434, 3060, ['ikon'], 'medium', '366:UT:SNTL'], // Brighton
    ['park-city', 'Park City', 'Wasatch', 40.6514, -111.508, 2073, 3056, ['epic'], 'medium', '814:UT:SNTL'], // Thaynes Canyon
    ['deer-valley', 'Deer Valley', 'Wasatch', 40.6374, -111.4783, 1966, 2917, ['ikon'], 'medium', '814:UT:SNTL'], // Thaynes Canyon
    ['snowbasin', 'Snowbasin', 'Wasatch', 41.216, -111.8568, 1966, 2885, ['ikon', 'mountain-collective'], 'high', '332:UT:SNTL'], // Ben Lomond Peak
    ['powder-mountain', 'Powder Mountain', 'Wasatch', 41.3792, -111.7807, 2075, 2872, ['independent'], 'medium', '1300:UT:SNTL'], // Powder Mountain
    ['sundance', 'Sundance', 'Wasatch', 40.3925, -111.5807, 1859, 2515, ['independent'], 'medium', '820:UT:SNTL'], // Timpanogos Divide
    ['beaver-mountain', 'Beaver Mountain', 'Bear River Range', 41.968, -111.544, 2182, 2701, ['indy'], 'low', '1115:UT:SNTL'], // Klondike Narrows
    ['brian-head', 'Brian Head', 'Markagunt Plateau', 37.6926, -112.8484, 2926, 3322, ['independent'], 'high', '1154:UT:SNTL'], // Brian Head
  ]),
  ...resortsIn('US', 'Colorado', 'America/Denver', [
    ['vail', 'Vail', 'Sawatch Range', 39.6061, -106.355, 2475, 3527, ['epic'], 'medium', '842:CO:SNTL'], // Vail Mountain
    ['aspen-snowmass', 'Aspen Snowmass', 'Elk Mountains', 39.2093, -106.9495, 2472, 3813, ['ikon', 'mountain-collective'], 'high', '737:CO:SNTL'], // Schofield Pass
    ['aspen-highlands', 'Aspen Highlands', 'Elk Mountains', 39.1821, -106.8568, 2451, 3777, ['ikon', 'mountain-collective'], 'high', '1326:CO:SNTL'], // Castle Peak
    ['aspen-mountain', 'Aspen Mountain', 'Elk Mountains', 39.1761, -106.8293, 2422, 3433, ['ikon', 'mountain-collective'], 'high', '1326:CO:SNTL'], // Castle Peak
    ['buttermilk', 'Buttermilk', 'Elk Mountains', 39.199, -106.8613, 2400, 3018, ['ikon', 'mountain-collective'], 'low', '1101:CO:SNTL'], // Chapman Tunnel
    ['breckenridge', 'Breckenridge', 'Tenmile Range', 39.48, -106.067, 2926, 3962, ['epic'], 'high', '415:CO:SNTL'], // Copper Mountain
    ['keystone', 'Keystone', 'Front Range', 39.605, -105.9437, 2829, 3782, ['epic'], 'medium', '505:CO:SNTL'], // Grizzly Peak
    ['beaver-creek', 'Beaver Creek', 'Sawatch Range', 39.6042, -106.5165, 2469, 3488, ['epic'], 'medium', '1040:CO:SNTL'], // Mccoy Park
    ['steamboat', 'Steamboat', 'Park Range', 40.4572, -106.8045, 2103, 3221, ['ikon'], 'medium', '457:CO:SNTL'], // Dry Lake
    ['telluride', 'Telluride', 'San Juan Mountains', 37.9362, -107.8467, 2659, 4008, ['epic'], 'high', '1344:CO:SNTL'], // Alta Lakes
    ['crested-butte', 'Crested Butte', 'Elk Mountains', 38.8986, -106.9652, 2859, 3707, ['epic'], 'high', '380:CO:SNTL'], // Butte
    ['winter-park', 'Winter Park', 'Front Range', 39.8868, -105.7625, 2743, 3676, ['ikon'], 'medium', '335:CO:SNTL'], // Berthoud Summit
    ['arapahoe-basin', 'Arapahoe Basin', 'Front Range', 39.6425, -105.8719, 3206, 3978, ['ikon'], 'high', '505:CO:SNTL'], // Grizzly Peak
    ['copper-mountain', 'Copper Mountain', 'Tenmile Range', 39.4914, -106.1544, 2960, 3792, ['ikon'], 'high', '415:CO:SNTL'], // Copper Mountain
    ['loveland', 'Loveland', 'Front Range', 39.68, -105.8979, 3292, 3966, ['indy'], 'high', '602:CO:SNTL'], // Loveland Basin
    ['silverton', 'Silverton Mountain', 'San Juan Mountains', 37.884, -107.665, 3170, 4111, ['independent'], 'high', '713:CO:SNTL'], // Red Mountain Pass
    ['wolf-creek', 'Wolf Creek', 'San Juan Mountains', 37.472, -106.793, 3139, 3628, ['independent'], 'medium', '874:CO:SNTL'], // Wolf Creek Summit
    ['eldora', 'Eldora', 'Front Range', 39.9372, -105.5827, 2804, 3231, ['ikon'], 'high', '564:CO:SNTL'], // Lake Eldora
    ['purgatory', 'Purgatory', 'San Juan Mountains', 37.6303, -107.814, 2680, 3299, ['independent'], 'medium', '387:CO:SNTL'], // Cascade #2
    ['monarch', 'Monarch Mountain', 'Sawatch Range', 38.5123, -106.3312, 3270, 3643, ['independent'], 'high', '701:CO:SNTL'], // Porphyry Creek
  ]),
  ...resortsIn('US', 'Wyoming', 'America/Denver', [
    ['jackson-hole', 'Jackson Hole', 'Tetons', 43.5827, -110.822, 1924, 3185, ['ikon', 'mountain-collective'], 'high', '689:WY:SNTL'], // Phillips Bench
    ['grand-targhee', 'Grand Targhee', 'Tetons', 43.787, -110.9566, 2393, 3024, ['mountain-collective'], 'high', '1082:WY:SNTL'], // Grand Targhee
    ['snow-king', 'Snow King Mountain', 'Gros Ventre Range', 43.4722, -110.7576, 1897, 2380, ['indy'], 'medium'],
  ]),
  ...resortsIn('US', 'Montana', 'America/Denver', [
    ['big-sky', 'Big Sky', 'Madison Range', 45.2846, -111.4019, 2072, 3403, ['ikon', 'mountain-collective'], 'high', '590:MT:SNTL'], // Lone Mountain
    ['bridger-bowl', 'Bridger Bowl', 'Bridger Range', 45.8177, -110.8986, 1859, 2682, ['independent'], 'high', '365:MT:SNTL'], // Brackett Creek
    ['whitefish', 'Whitefish Mountain', 'Whitefish Range', 48.4819, -114.3556, 1361, 2078, ['independent'], 'medium'],
    ['red-lodge', 'Red Lodge Mountain', 'Beartooth Mountains', 45.189, -109.3366, 2134, 2870, ['indy'], 'high', '407:MT:SNTL'], // Cole Creek
    ['lost-trail', 'Lost Trail Powder Mountain', 'Bitterroot Range', 45.6927, -113.9524, 1951, 2499, ['indy'], 'medium', '727:MT:SNTL'], // Saddle Mtn.
    ['montana-snowbowl', 'Montana Snowbowl', 'Rattlesnake Mountains', 47.0151, -114.0004, 1524, 2316, ['indy'], 'medium', '901:MT:SNTL'], // Stuart Mountain
  ]),
  ...resortsIn('US', 'Idaho', 'America/Boise', [
    ['sun-valley', 'Sun Valley', 'Smoky Mountains', 43.672, -114.3818, 1752, 2789, ['ikon', 'mountain-collective'], 'high', '895:ID:SNTL'], // Chocolate Gulch
    ['bogus-basin', 'Bogus Basin', 'Boise Mountains', 43.7641, -116.1022, 1768, 2311, ['independent'], 'medium', '978:ID:SNTL'], // Bogus Basin
    ['brundage', 'Brundage Mountain', 'Salmon River Mountains', 45.0056, -116.1542, 1780, 2328, ['indy'], 'medium', '370:ID:SNTL'], // Brundage Reservoir
    ['tamarack', 'Tamarack Resort', 'West Mountains', 44.6694, -116.1281, 1494, 2347, ['ikon', 'indy'], 'medium', '782:ID:SNTL'], // Puhi Flat
  ]),
  ...resortsIn('US', 'Idaho', 'America/Los_Angeles', [
    ['schweitzer', 'Schweitzer', 'Selkirk Mountains', 48.3687, -116.6224, 1207, 1951, ['ikon'], 'medium', '738:ID:SNTL'], // Schweitzer Basin
    ['silver-mountain', 'Silver Mountain', 'Coeur d’Alene Mountains', 47.4962, -116.14, 1250, 1920, ['indy'], 'medium', '803:ID:SNTL'], // Sunset
  ]),
  ...resortsIn('US', 'California', 'America/Los_Angeles', [
    ['palisades-tahoe', 'Palisades Tahoe', 'Sierra Nevada', 39.1969, -120.2357, 1890, 2758, ['ikon'], 'high', '784:CA:SNTL'], // Palisades Tahoe
    ['mammoth-mountain', 'Mammoth Mountain', 'Sierra Nevada', 37.6308, -119.0326, 2424, 3369, ['ikon'], 'high'],
    ['heavenly', 'Heavenly', 'Sierra Nevada', 38.9353, -119.94, 2029, 3068, ['epic'], 'high', '518:CA:SNTL'], // Heavenly Valley
    ['northstar', 'Northstar California', 'Sierra Nevada', 39.2746, -120.121, 1929, 2624, ['epic'], 'low', '834:CA:SNTL'], // Truckee #2
    ['kirkwood', 'Kirkwood', 'Sierra Nevada', 38.6847, -120.0652, 2377, 2987, ['epic'], 'high', '1067:CA:SNTL'], // Carson Pass
    ['sugar-bowl', 'Sugar Bowl', 'Sierra Nevada', 39.3047, -120.3353, 2098, 2555, ['mountain-collective'], 'high', '428:CA:SNTL'], // Css Lab
    ['sierra-at-tahoe', 'Sierra-at-Tahoe', 'Sierra Nevada', 38.8002, -120.0805, 2097, 2698, ['ikon'], 'medium', '463:CA:SNTL'], // Echo Peak
    ['june-mountain', 'June Mountain', 'Sierra Nevada', 37.7675, -119.0906, 2299, 3075, ['ikon'], 'medium'],
    ['bear-mountain', 'Bear Mountain', 'San Bernardino Mountains', 34.2264, -116.8604, 2177, 2684, ['ikon'], 'medium'],
    ['snow-summit', 'Snow Summit', 'San Bernardino Mountains', 34.2361, -116.8898, 2134, 2499, ['ikon'], 'medium'],
    ['bear-valley', 'Bear Valley', 'Sierra Nevada', 38.4925, -120.0445, 2012, 2591, ['indy'], 'medium', '356:CA:SNTL'], // Blue Lakes
  ]),
  ...resortsIn('US', 'Oregon', 'America/Los_Angeles', [
    ['mt-bachelor', 'Mt. Bachelor', 'Cascade Range', 44.0023, -121.6781, 1737, 2764, ['ikon'], 'high', '815:OR:SNTL'], // Three Creeks Meadow
    ['timberline', 'Timberline Lodge', 'Cascade Range', 45.3311, -121.711, 1219, 2603, ['independent'], 'high', '651:OR:SNTL'], // Mt Hood Test Site
    ['mt-hood-meadows', 'Mt. Hood Meadows', 'Cascade Range', 45.3317, -121.6656, 1378, 2225, ['indy'], 'high', '651:OR:SNTL'], // Mt Hood Test Site
    ['hoodoo', 'Hoodoo', 'Cascade Range', 44.4085, -121.8712, 1425, 1743, ['indy'], 'medium', '526:OR:SNTL'], // Hogg Pass
  ]),
  ...resortsIn('US', 'Washington', 'America/Los_Angeles', [
    ['mt-baker', 'Mt. Baker', 'North Cascades', 48.857, -121.6695, 1067, 1551, ['independent'], 'medium', '909:WA:SNTL'], // Wells Creek
    ['crystal-mountain', 'Crystal Mountain', 'Cascade Range', 46.9359, -121.4741, 1341, 2137, ['ikon'], 'high', '642:WA:SNTL'], // Morse Lake
    ['stevens-pass', 'Stevens Pass', 'Cascade Range', 47.7448, -121.089, 1238, 1781, ['epic'], 'medium', '791:WA:SNTL'], // Stevens Pass
    ['snoqualmie', 'The Summit at Snoqualmie', 'Cascade Range', 47.4207, -121.422, 957, 1652, ['ikon'], 'medium', '672:WA:SNTL'], // Olallie Meadows
    ['white-pass', 'White Pass', 'Cascade Range', 46.6388, -121.391, 1372, 1981, ['indy'], 'medium', '863:WA:SNTL'], // White Pass E.S.
  ]),
  ...resortsIn('US', 'Alaska', 'America/Anchorage', [
    ['alyeska', 'Alyeska', 'Chugach Mountains', 60.9688, -149.0914, 76, 1201, ['ikon'], 'high', '1103:AK:SNTL'], // Mt. Alyeska
    ['arctic-valley', 'Arctic Valley', 'Chugach Mountains', 61.2465, -149.5341, 762, 1189, ['indy'], 'high', '946:AK:SNTL'], // Indian Pass
  ]),
  ...resortsIn('US', 'Alaska', 'America/Juneau', [
    ['eaglecrest', 'Eaglecrest', 'Boundary Ranges', 58.2667, -134.517, 366, 792, ['indy'], 'high'],
  ]),
  ...resortsIn('US', 'New Mexico', 'America/Denver', [
    ['taos', 'Taos Ski Valley', 'Sangre de Cristo Mountains', 36.5958, -105.4545, 2849, 3804, ['ikon', 'mountain-collective'], 'high', '1168:NM:SNTL'], // Taos Powderhorn
    ['ski-santa-fe', 'Ski Santa Fe', 'Sangre de Cristo Mountains', 35.7967, -105.8022, 3155, 3672, ['independent'], 'medium', '922:NM:SNTL'], // Santa Fe
    ['angel-fire', 'Angel Fire', 'Sangre de Cristo Mountains', 36.387, -105.2722, 2621, 3258, ['independent'], 'medium', '1170:NM:SNTL'], // Palo
  ]),
  ...resortsIn('US', 'Arizona', 'America/Phoenix', [
    ['arizona-snowbowl', 'Arizona Snowbowl', 'San Francisco Peaks', 35.3308, -111.7051, 2804, 3505, ['independent'], 'high', '927:AZ:SNTL'], // Snowslide Canyon
  ]),
  ...resortsIn('US', 'Vermont', 'America/New_York', [
    ['stowe', 'Stowe', 'Green Mountains', 44.5303, -72.7812, 390, 1105, ['epic'], 'high'],
    ['jay-peak', 'Jay Peak', 'Green Mountains', 44.9385, -72.504, 533, 1177, ['indy'], 'high'],
    ['killington', 'Killington', 'Green Mountains', 43.626, -72.7975, 355, 1293, ['ikon'], 'high'],
    ['sugarbush', 'Sugarbush', 'Green Mountains', 44.136, -72.8943, 452, 1245, ['ikon'], 'high'],
    ['mad-river-glen', 'Mad River Glen', 'Green Mountains', 44.203, -72.9174, 488, 1109, ['independent'], 'medium'],
    ['stratton', 'Stratton', 'Green Mountains', 43.1132, -72.9072, 571, 1181, ['ikon'], 'medium'],
    ['okemo', 'Okemo', 'Green Mountains', 43.4015, -72.717, 349, 1019, ['epic'], 'medium'],
    ['smugglers-notch', 'Smugglers’ Notch', 'Green Mountains', 44.5884, -72.79, 314, 1110, ['indy'], 'medium'],
    ['mount-snow', 'Mount Snow', 'Green Mountains', 42.9603, -72.9204, 579, 1097, ['epic'], 'medium'],
    ['bolton-valley', 'Bolton Valley', 'Green Mountains', 44.4215, -72.85, 440, 960, ['indy'], 'medium'],
  ]),
  ...resortsIn('US', 'New Hampshire', 'America/New_York', [
    ['loon', 'Loon Mountain', 'White Mountains', 44.0365, -71.6216, 262, 930, ['ikon'], 'medium'],
    ['cannon', 'Cannon Mountain', 'White Mountains', 44.1783, -71.7019, 579, 1244, ['indy'], 'high'],
    ['wildcat', 'Wildcat Mountain', 'White Mountains', 44.264, -71.239, 594, 1238, ['epic'], 'high'],
    ['bretton-woods', 'Bretton Woods', 'White Mountains', 44.2586, -71.449, 488, 945, ['independent'], 'low'],
    ['waterville-valley', 'Waterville Valley', 'White Mountains', 43.9657, -71.5321, 604, 1220, ['indy'], 'medium'],
  ]),
  ...resortsIn('US', 'Maine', 'America/New_York', [
    ['sugarloaf', 'Sugarloaf', 'Longfellow Mountains', 45.031, -70.313, 432, 1291, ['ikon', 'mountain-collective'], 'high'],
    ['sunday-river', 'Sunday River', 'Mahoosuc Range', 44.4731, -70.8565, 244, 960, ['ikon', 'mountain-collective'], 'medium'],
    ['saddleback', 'Saddleback', 'Longfellow Mountains', 44.946, -70.5272, 750, 1256, ['indy'], 'high'],
  ]),
  ...resortsIn('US', 'New York', 'America/New_York', [
    ['whiteface', 'Whiteface', 'Adirondacks', 44.3539, -73.8614, 372, 1417, ['mountain-collective'], 'high'],
    ['gore', 'Gore Mountain', 'Adirondacks', 43.6722, -74.0069, 304, 1097, ['independent'], 'medium'],
    ['holiday-valley', 'Holiday Valley', 'Allegheny Plateau', 42.2622, -78.6676, 457, 686, ['independent'], 'low'],
    ['hunter-mountain', 'Hunter Mountain', 'Catskills', 42.203, -74.215, 488, 975, ['epic'], 'medium'],
  ]),
  ...resortsIn('US', 'Michigan', 'America/Detroit', [
    ['mount-bohemia', 'Mount Bohemia', 'Keweenaw Range', 47.387, -88.0235, 183, 457, ['independent'], 'medium'],
    ['boyne-mountain', 'Boyne Mountain', 'Northern Michigan Highlands', 45.1625, -84.9307, 189, 341, ['ikon'], 'low'],
  ]),
  ...resortsIn('US', 'West Virginia', 'America/New_York', [
    ['snowshoe', 'Snowshoe', 'Allegheny Mountains', 38.4129, -79.9938, 1018, 1478, ['ikon'], 'medium'],
  ]),

  ...resortsIn('CA', 'British Columbia', 'America/Vancouver', [
    ['whistler-blackcomb', 'Whistler Blackcomb', 'Coast Mountains', 50.1163, -122.9574, 675, 2284, ['epic'], 'high'],
    ['revelstoke', 'Revelstoke', 'Selkirk Mountains', 50.9583, -118.1638, 512, 2225, ['ikon', 'mountain-collective'], 'high'],
    ['red-mountain', 'RED Mountain', 'Monashee Mountains', 49.1033, -117.8461, 1185, 2075, ['ikon'], 'medium'],
    ['whitewater', 'Whitewater', 'Selkirk Mountains', 49.4452, -117.1459, 1380, 2045, ['independent'], 'medium'],
    ['big-white', 'Big White', 'Monashee Mountains', 49.7217, -118.929, 1508, 2319, ['indy'], 'medium'],
    ['sun-peaks', 'Sun Peaks', 'Shuswap Highland', 50.8841, -119.8825, 1255, 2152, ['ikon', 'mountain-collective'], 'medium'],
    ['silverstar', 'SilverStar', 'Monashee Mountains', 50.359, -119.059, 1155, 1915, ['ikon'], 'medium'],
    ['cypress-mountain', 'Cypress Mountain', 'North Shore Mountains', 49.3958, -123.2046, 824, 1440, ['ikon'], 'medium'],
    ['grouse-mountain', 'Grouse Mountain', 'North Shore Mountains', 49.379, -123.081, 850, 1231, ['ikon'], 'medium'],
    ['apex-mountain', 'Apex Mountain', 'Okanagan Range', 49.3904, -119.9046, 1575, 2178, ['indy'], 'high'],
  ]),
  ...resortsIn('CA', 'British Columbia', 'America/Edmonton', [
    ['kicking-horse', 'Kicking Horse', 'Purcell Mountains', 51.2974, -117.047, 1190, 2505, ['epic'], 'high'],
    ['fernie', 'Fernie', 'Lizard Range', 49.4633, -115.0855, 1052, 2134, ['epic'], 'high'],
    ['panorama', 'Panorama', 'Purcell Mountains', 50.4591, -116.2383, 1160, 2450, ['ikon', 'mountain-collective'], 'high'],
    ['kimberley', 'Kimberley', 'Purcell Mountains', 49.6874, -116.004, 1230, 1982, ['epic'], 'medium'],
  ]),
  ...resortsIn('CA', 'Alberta', 'America/Edmonton', [
    ['banff-sunshine', 'Banff Sunshine', 'Canadian Rockies', 51.0783, -115.7772, 1658, 2730, ['ikon', 'mountain-collective'], 'high'],
    ['lake-louise', 'Lake Louise', 'Canadian Rockies', 51.4419, -116.1622, 1646, 2637, ['ikon', 'mountain-collective'], 'high'],
    ['marmot-basin', 'Marmot Basin', 'Canadian Rockies', 52.7992, -118.0839, 1698, 2612, ['mountain-collective'], 'high'],
    ['mt-norquay', 'Mt. Norquay', 'Canadian Rockies', 51.202, -115.5989, 1630, 2133, ['ikon'], 'medium'],
    ['castle-mountain', 'Castle Mountain', 'Canadian Rockies', 49.3189, -114.411, 1425, 2295, ['indy'], 'high'],
  ]),
  ...resortsIn('CA', 'Quebec', 'America/Toronto', [
    ['mont-tremblant', 'Mont-Tremblant', 'Laurentians', 46.2133, -74.5853, 230, 875, ['ikon'], 'medium'],
    ['le-massif', 'Le Massif de Charlevoix', 'Laurentians', 47.28, -70.583, 36, 806, ['ikon', 'mountain-collective'], 'high'],
    ['mont-sainte-anne', 'Mont-Sainte-Anne', 'Laurentians', 47.0824, -70.905, 175, 800, ['epic'], 'medium'],
    ['bromont', 'Bromont', 'Appalachians', 45.3025, -72.6381, 185, 565, ['mountain-collective'], 'low'],
    ['stoneham', 'Stoneham', 'Laurentians', 47.031, -71.383, 212, 632, ['epic'], 'medium'],
  ]),

  ...resortsIn('FR', 'Haute-Savoie', 'Europe/Paris', [
    ['chamonix', 'Chamonix', 'Mont Blanc Massif', 45.9237, 6.8643, 1035, 3275, ['ikon', 'mountain-collective'], 'high'],
    ['avoriaz', 'Avoriaz', 'Chablais Alps', 46.1912, 6.7737, 1100, 2466, ['indy'], 'high'],
    ['megeve', 'Megève', 'Mont Blanc Massif', 45.8568, 6.6326, 1113, 2350, ['ikon', 'mountain-collective'], 'medium'],
    ['les-gets', 'Les Gets', 'Chablais Alps', 46.1587, 6.6693, 1172, 2002, ['indy'], 'medium'],
  ]),
  ...resortsIn('FR', 'Savoie', 'Europe/Paris', [
    ['val-disere', 'Val d’Isère', 'Vanoise Massif', 45.4477, 6.9798, 1850, 3456, ['independent'], 'high'],
    ['tignes', 'Tignes', 'Vanoise Massif', 45.4681, 6.9069, 1550, 3456, ['independent'], 'high'],
    ['val-thorens', 'Val Thorens', 'Vanoise Massif', 45.2975, 6.5829, 1800, 3230, ['epic'], 'high'],
    ['courchevel', 'Courchevel', 'Vanoise Massif', 45.4154, 6.6343, 1100, 2738, ['epic'], 'medium'],
    ['meribel', 'Méribel', 'Vanoise Massif', 45.3966, 6.5657, 1100, 2952, ['epic'], 'medium'],
    ['la-plagne', 'La Plagne', 'Vanoise Massif', 45.5061, 6.6773, 1250, 3080, ['independent'], 'high'],
    ['les-arcs', 'Les Arcs', 'Vanoise Massif', 45.5715, 6.8288, 1200, 3226, ['independent'], 'high'],
  ]),
  ...resortsIn('FR', 'Hautes-Alpes', 'Europe/Paris', [
    ['la-grave', 'La Grave', 'Écrins Massif', 45.0442, 6.3031, 1450, 3550, ['independent'], 'high'],
    ['serre-chevalier', 'Serre Chevalier', 'Écrins Massif', 44.9413, 6.5591, 1200, 2800, ['independent'], 'medium'],
  ]),
  ...resortsIn('FR', 'Isère', 'Europe/Paris', [
    ['alpe-dhuez', 'Alpe d’Huez', 'Grandes Rousses', 45.0924, 6.069, 1125, 3330, ['independent'], 'high'],
    ['les-deux-alpes', 'Les Deux Alpes', 'Écrins Massif', 45.0076, 6.1244, 1300, 3600, ['independent'], 'high'],
  ]),

  ...resortsIn('CH', 'Valais', 'Europe/Zurich', [
    ['zermatt', 'Zermatt', 'Pennine Alps', 46.0119, 7.7475, 1620, 3883, ['ikon'], 'high'],
    ['verbier', 'Verbier', 'Pennine Alps', 46.0927, 7.2343, 821, 3330, ['epic'], 'high'],
    ['saas-fee', 'Saas-Fee', 'Pennine Alps', 46.104, 7.924, 1800, 3600, ['independent'], 'high'],
    ['crans-montana', 'Crans-Montana', 'Bernese Alps', 46.3178, 7.482, 1500, 2927, ['epic'], 'high'],
  ]),
  ...resortsIn('CH', 'Graubünden', 'Europe/Zurich', [
    ['st-moritz', 'St. Moritz', 'Albula Alps', 46.497, 9.838, 1720, 3057, ['ikon'], 'high'],
    ['davos', 'Davos Klosters', 'Plessur Alps', 46.8134, 9.833, 810, 2844, ['independent'], 'high'],
    ['laax', 'Laax', 'Glarus Alps', 46.829, 9.2641, 1100, 3018, ['independent'], 'high'],
  ]),
  ...resortsIn('CH', 'Obwalden', 'Europe/Zurich', [
    ['engelberg', 'Engelberg-Titlis', 'Uri Alps', 46.814, 8.396, 1000, 3020, ['independent'], 'high'],
  ]),
  ...resortsIn('CH', 'Uri', 'Europe/Zurich', [
    ['andermatt', 'Andermatt', 'Lepontine Alps', 46.6288, 8.6121, 1444, 2961, ['epic'], 'high'],
  ]),
  ...resortsIn('CH', 'Bern', 'Europe/Zurich', [
    ['grindelwald', 'Grindelwald-Wengen', 'Bernese Alps', 46.6125, 8.0123, 1034, 2320, ['independent'], 'high'],
  ]),

  ...resortsIn('AT', 'Tyrol', 'Europe/Vienna', [
    ['st-anton', 'St. Anton am Arlberg', 'Lechtal Alps', 47.127, 10.2635, 1304, 2811, ['epic'], 'high'],
    ['ischgl', 'Ischgl', 'Samnaun Alps', 47.0079, 10.2889, 1377, 2872, ['ikon'], 'high'],
    ['kitzbuhel', 'Kitzbühel', 'Kitzbühel Alps', 47.4422, 12.3883, 800, 2000, ['ikon'], 'medium'],
    ['solden', 'Sölden', 'Ötztal Alps', 46.9602, 11.0075, 1350, 3340, ['epic'], 'high'],
    ['mayrhofen', 'Mayrhofen', 'Zillertal Alps', 47.1634, 11.8606, 630, 2500, ['epic'], 'high'],
    ['hintertux', 'Hintertux Glacier', 'Zillertal Alps', 47.0946, 11.6791, 1500, 3250, ['epic'], 'high'],
  ]),
  ...resortsIn('AT', 'Vorarlberg', 'Europe/Vienna', [
    ['lech-zurs', 'Lech Zürs', 'Lechquellen Mountains', 47.2094, 10.1412, 1450, 2450, ['epic'], 'high'],
  ]),
  ...resortsIn('AT', 'Salzburg', 'Europe/Vienna', [
    ['saalbach', 'Saalbach Hinterglemm', 'Kitzbühel Alps', 47.3906, 12.6362, 830, 2096, ['epic'], 'medium'],
    ['obertauern', 'Obertauern', 'Radstadt Tauern', 47.2476, 13.558, 1630, 2313, ['indy'], 'high'],
  ]),

  ...resortsIn('IT', 'Veneto', 'Europe/Rome', [
    ['cortina-dampezzo', 'Cortina d’Ampezzo', 'Dolomites', 46.547, 12.115, 1224, 2930, ['ikon'], 'high'],
  ]),
  ...resortsIn('IT', 'Aosta Valley', 'Europe/Rome', [
    ['courmayeur', 'Courmayeur', 'Mont Blanc Massif', 45.7903, 6.9422, 1224, 2755, ['ikon'], 'high'],
    ['cervinia', 'Breuil-Cervinia', 'Pennine Alps', 45.939, 7.6332, 1524, 3480, ['ikon'], 'high'],
  ]),
  ...resortsIn('IT', 'Lombardy', 'Europe/Rome', [
    ['livigno', 'Livigno', 'Livigno Alps', 46.5311, 10.1357, 1816, 2798, ['independent'], 'high'],
  ]),
  ...resortsIn('IT', 'Trentino', 'Europe/Rome', [
    ['madonna-di-campiglio', 'Madonna di Campiglio', 'Brenta Dolomites', 46.231, 10.827, 1500, 2504, ['epic'], 'medium'],
  ]),
  ...resortsIn('IT', 'South Tyrol', 'Europe/Rome', [
    ['val-gardena', 'Val Gardena', 'Dolomites', 46.5568, 11.7587, 1236, 2518, ['ikon'], 'high'],
    ['alta-badia', 'Alta Badia', 'Dolomites', 46.553, 11.8764, 1324, 2778, ['ikon'], 'medium'],
  ]),

  ...resortsIn('NO', 'Buskerud', 'Europe/Oslo', [
    ['hemsedal', 'Hemsedal', 'Scandinavian Mountains', 60.862, 8.5163, 640, 1450, ['independent'], 'high'],
  ]),
  ...resortsIn('NO', 'Nordland', 'Europe/Oslo', [
    ['narvik', 'Narvikfjellet', 'Scandinavian Mountains', 68.4318, 17.4481, 100, 1006, ['independent'], 'high'],
  ]),
  ...resortsIn('NO', 'Innlandet', 'Europe/Oslo', [
    ['hafjell', 'Hafjell', 'Scandinavian Mountains', 61.2342, 10.4484, 195, 1030, ['indy'], 'medium'],
    ['kvitfjell', 'Kvitfjell', 'Scandinavian Mountains', 61.4737, 10.131, 200, 1039, ['indy'], 'medium'],
    ['trysil', 'Trysil', 'Scandinavian Mountains', 61.3076, 12.242, 415, 1100, ['independent'], 'medium'],
  ]),

  ...resortsIn('SE', 'Jämtland', 'Europe/Stockholm', [
    ['are', 'Åre', 'Scandinavian Mountains', 63.3992, 13.079, 384, 1274, ['independent'], 'high'],
  ]),
  ...resortsIn('SE', 'Norrbotten', 'Europe/Stockholm', [
    ['riksgransen', 'Riksgränsen', 'Scandinavian Mountains', 68.4257, 18.125, 522, 909, ['indy'], 'high'],
  ]),

  ...resortsIn('JP', 'Hokkaido', 'Asia/Tokyo', [
    ['niseko-united', 'Niseko United', 'Niseko Range', 42.8665, 140.6975, 260, 1200, ['ikon', 'mountain-collective'], 'high'],
    ['rusutsu', 'Rusutsu', 'Shiribetsu Massif', 42.7498, 140.9031, 400, 994, ['epic'], 'medium'],
    ['furano', 'Furano', 'Yūbari Mountains', 43.3312, 142.3507, 235, 1074, ['ikon'], 'medium'],
    ['kiroro', 'Kiroro', 'Yoichi Mountains', 43.0683, 140.9876, 570, 1180, ['independent'], 'medium'],
    ['asahidake', 'Asahidake', 'Daisetsuzan', 43.6516, 142.8043, 1100, 1600, ['independent'], 'high'],
    ['kamui-ski-links', 'Kamui Ski Links', 'Yūbari Mountains', 43.699, 142.189, 150, 751, ['indy'], 'medium'],
  ]),
  ...resortsIn('JP', 'Nagano', 'Asia/Tokyo', [
    ['hakuba-valley', 'Hakuba Valley', 'Japanese Alps', 36.7011, 137.8283, 760, 1831, ['epic'], 'high'],
    ['nozawa-onsen', 'Nozawa Onsen', 'Mikuni Mountains', 36.9184, 138.4496, 565, 1650, ['independent'], 'medium'],
    ['shiga-kogen', 'Shiga Kogen', 'Jōshin’etsu Highlands', 36.7162, 138.4967, 1325, 2307, ['ikon'], 'high'],
    ['madarao', 'Madarao Mountain', 'Sekida Mountains', 36.8526, 138.2945, 910, 1350, ['ikon'], 'medium'],
  ]),
  ...resortsIn('JP', 'Niigata', 'Asia/Tokyo', [
    ['myoko-kogen', 'Myoko Kogen (Suginohara)', 'Kubiki Mountains', 36.8663, 138.1423, 731, 1855, ['ikon'], 'medium'],
    ['arai', 'Arai Mountain Resort', 'Kubiki Mountains', 36.9894, 138.1811, 329, 1280, ['ikon'], 'high'],
  ]),
  ...resortsIn('JP', 'Yamagata', 'Asia/Tokyo', [
    ['zao-onsen', 'Zao Onsen', 'Ōu Mountains', 38.1662, 140.4047, 780, 1661, ['ikon'], 'high'],
  ]),
  ...resortsIn('JP', 'Iwate', 'Asia/Tokyo', [
    ['appi-kogen', 'Appi Kogen', 'Ōu Mountains', 40.0006, 140.9667, 620, 1304, ['ikon'], 'medium'],
  ]),

  ...resortsIn('NZ', 'Otago', 'Pacific/Auckland', [
    ['treble-cone', 'Treble Cone', 'Southern Alps', -44.634, 168.895, 1260, 1960, ['independent'], 'high'],
    ['the-remarkables', 'The Remarkables', 'Southern Alps', -45.0548, 168.8143, 1475, 1943, ['ikon', 'mountain-collective'], 'high'],
    ['coronet-peak', 'Coronet Peak', 'Southern Alps', -44.9278, 168.7361, 1187, 1649, ['ikon', 'mountain-collective'], 'high'],
    ['cardrona', 'Cardrona', 'Crown Range', -44.8732, 168.948, 1260, 1860, ['independent'], 'high'],
  ]),
  ...resortsIn('NZ', 'Canterbury', 'Pacific/Auckland', [
    ['mt-hutt', 'Mt. Hutt', 'Southern Alps', -43.4918, 171.5486, 1403, 2086, ['ikon'], 'high'],
  ]),

  ...resortsIn('CL', 'Santiago Metropolitan', 'America/Santiago', [
    ['valle-nevado', 'Valle Nevado', 'Andes', -33.3547, -70.2483, 2860, 3670, ['ikon', 'mountain-collective'], 'high'],
    ['la-parva', 'La Parva', 'Andes', -33.3377, -70.2882, 2653, 3574, ['independent'], 'high'],
  ]),
  ...resortsIn('CL', 'Valparaíso', 'America/Santiago', [
    ['portillo', 'Portillo', 'Andes', -32.8361, -70.1298, 2590, 3310, ['independent'], 'high'],
  ]),
  ...resortsIn('CL', 'Araucanía', 'America/Santiago', [
    ['corralco', 'Corralco', 'Andes', -38.4032, -71.5489, 1550, 2400, ['indy'], 'high'],
  ]),

  ...resortsIn('AR', 'Río Negro', 'America/Argentina/Salta', [
    ['cerro-catedral', 'Cerro Catedral', 'Andes', -41.1675, -71.4433, 1030, 2180, ['independent'], 'high'],
  ]),
  ...resortsIn('AR', 'Mendoza', 'America/Argentina/Mendoza', [
    ['las-lenas', 'Las Leñas', 'Andes', -35.148, -70.0843, 2240, 3430, ['independent'], 'high'],
  ]),
  ...resortsIn('AR', 'Neuquén', 'America/Argentina/Salta', [
    ['chapelco', 'Chapelco', 'Andes', -40.201, -71.318, 1250, 1980, ['independent'], 'high'],
  ]),
];
