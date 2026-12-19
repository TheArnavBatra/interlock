/**
 * Where a Daily picture can be set. Each place has a few scenes (what the picture
 * shows), titles (shown after solving), clue hints (shown before solving: they
 * suggest the place without naming it) and banned words a clue must never use.
 *
 * `times` lists the times of day that suit the place; `outdoor` says whether
 * weather and season can show; `under` marks places with no sky at all; `seasons`
 * limits which seasons suit the place.
 */
export type Time = 'dawn' | 'morning' | 'afternoon' | 'golden' | 'dusk' | 'night';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export interface Place {
  id: string;
  titles: string[];
  scenes: string[];
  hints: string[];
  banned: string[];
  times: Time[];
  outdoor: boolean;
  under?: boolean;
  /** Seasons that suit an outdoor place (default: any); 'none' shows no season. */
  seasons?: Season[] | 'none';
}

const DAY: Time[] = ['dawn', 'morning', 'afternoon', 'golden', 'dusk'];

export const PLACES: Place[] = [
  {
    id: 'country-railway', outdoor: true, times: DAY,
    titles: ['The little line through the fields', 'Two carriages, no hurry'],
    scenes: [
      'a small two-carriage train crossing a stone bridge over a stream in the Japanese countryside, rice terraces, farmhouses with tiled roofs, a level crossing with a red signal',
      'a tiny rural railway station in Japan with a wooden platform, potted plants, a bench and a vending machine, a train arriving between rice paddies and wooded hills',
    ],
    hints: ['Somewhere a timetable is kept by the rice', 'Unhurried, between the paddies', 'The paddies wave as it passes'],
    banned: ['train', 'rail', 'station', 'track', 'carriage'],
  },
  {
    id: 'italian-bakery', outdoor: false, times: ['dawn', 'morning'],
    titles: ['First batch of the morning', 'The corner bakery'],
    scenes: [
      'the inside of a cosy Italian bakery, wooden shelves of loaves, trays of pastries and biscotti, a brick oven glowing, flour sacks, a baker shaping dough on a marble counter',
      'a small Italian bakery counter seen from the door, glass cases of cornetti and tarts, hanging copper pans, jars, a window onto a cobbled street',
    ],
    hints: ['Something warm is rising before the town wakes', 'Flour in the air, and a glow in the brick', 'The first good smell of the street'],
    banned: ['bake', 'bread', 'loaf', 'pastr', 'oven', 'dough'],
  },
  {
    id: 'underwater-city', outdoor: false, under: true, times: ['morning', 'afternoon', 'dusk'],
    titles: ['The city under the sea', 'Streets the fish keep'],
    scenes: [
      'a whimsical underwater city of coral towers and round windows, schools of colourful fish swimming along the streets, kelp gardens, glowing anemones, sunbeams from above',
      'a sunken town square under the sea, domed houses made of shells, a clock tower wrapped in seaweed, turtles and fish drifting past lit windows',
    ],
    hints: ['A town where the traffic has fins', 'Every window has a current outside it', 'The streetlamps glow and sway'],
    banned: ['sea', 'ocean', 'underwater', 'fish', 'coral', 'water'],
  },
  {
    id: 'lantern-festival', outdoor: true, times: ['dusk', 'night'],
    titles: ['The night the lanterns rose', 'Lights over the river'],
    scenes: [
      'a floating lantern festival on a river at dusk, hundreds of glowing paper lanterns drifting on the water and rising into the air, people on wooden boats and a stone bridge, temple roofs on the banks',
      'a crowded riverside lantern festival, strings of lanterns over a market street, families releasing glowing lanterns from the water steps, reflections everywhere',
    ],
    hints: ['A hundred small wishes drifting upward', 'The river borrowed the stars for one night', 'Every light carries a quiet hope'],
    banned: ['lantern', 'festival', 'paper'],
  },
  {
    id: 'rainy-bookshop', outdoor: false, times: ['dusk', 'night'],
    titles: ['A tiny bookshop in the rain', 'Shelter between the shelves'],
    scenes: [
      'a tiny bookshop on a rainy evening, crammed shelves floor to ceiling, stacks of books, a sleeping cat on a chair, a warm lamp, rain streaking the shop window with the wet lit street outside',
      'the front of a narrow bookshop on a rainy evening street, a window full of books and a reading lamp, umbrellas, puddles reflecting the warm light, a bicycle leaning on the wall',
    ],
    hints: ['Rain outside, a thousand stories inside', 'A warm lamp, a sleeping cat, and spines in every colour', 'The best place to wait out the weather'],
    banned: ['book', 'shop', 'store', 'librar', 'read'],
  },
  {
    id: 'mountain-hut', seasons: ['summer', 'autumn'], outdoor: true, times: DAY,
    titles: ['The hut above the clouds', 'Halfway up the mountain'],
    scenes: [
      'a wooden alpine hut on a mountain path, wildflowers, a wooden bench with boots and a backpack, cows with bells, pine trees, mountain peaks behind with patches of snow',
    ],
    hints: ['Boots by the door, and a view worth the climb', 'Bells ring somewhere up the slope'],
    banned: ['mountain', 'alp', 'hut', 'cabin', 'hik'],
  },
  {
    id: 'harbour-market', outdoor: true, times: ['dawn', 'morning'],
    titles: ['Market day at the harbour', 'Early catch'],
    scenes: [
      'a busy fishing harbour market in the early morning, colourful boats moored close together, stalls of fish and lemons, nets and crates, gulls, painted houses on the quay',
    ],
    hints: ['Gulls arrived before the customers', 'Nets drying, crates stacked, everyone shouting prices'],
    banned: ['harbour', 'harbor', 'boat', 'fish', 'port', 'market'],
  },
  {
    id: 'greenhouse', outdoor: false, times: ['morning', 'afternoon', 'golden'],
    titles: ['The old glasshouse', 'Under glass'],
    scenes: [
      'inside a Victorian glasshouse full of plants, ferns, palms, hanging baskets, terracotta pots on wooden benches, a watering can, iron framework and fogged panes',
    ],
    hints: ['Warm air and dripping leaves behind the panes', 'Everything here is growing towards the roof'],
    banned: ['green', 'glasshouse', 'plant', 'conservator'],
  },
  {
    id: 'night-market', outdoor: true, times: ['night'],
    titles: ['After dark at the night market', 'Steam and string lights'],
    scenes: [
      'a lively Asian night market street, food stalls with steaming pots and skewers, string lights and paper lanterns, stools and small tables, crowds of people, shop fronts on both sides',
    ],
    hints: ['Steam rises under a canopy of little lights', 'Dinner is cooked a dozen different ways on one street'],
    banned: ['market', 'stall', 'food', 'night'],
  },
  {
    id: 'canal-town', outdoor: true, times: DAY,
    titles: ['The canal town', 'Bridges and window boxes'],
    scenes: [
      'a canal in an old European town, narrow tall houses with window boxes of flowers, small boats, bicycles on a humped bridge, cafe tables by the water',
    ],
    hints: ['Every street here is a little wet', 'Bicycles cross above, oars dip below'],
    banned: ['canal', 'boat', 'bridge', 'water'],
  },
  {
    id: 'treehouse', outdoor: true, times: DAY,
    titles: ['The house in the oak', 'Up the rope ladder'],
    scenes: [
      'an elaborate treehouse village in a huge old tree, rope bridges, little round windows, ladders, bunting, birdhouses, leafy branches all around',
    ],
    hints: ['Home is a long climb up', 'The neighbours here are mostly birds'],
    banned: ['tree', 'branch', 'oak', 'ladder'],
  },
  {
    id: 'ramen-counter', outdoor: false, times: ['dusk', 'night'],
    titles: ['Eight stools and a steaming pot', 'The noodle counter'],
    scenes: [
      'a small cosy ramen bar seen from a stool, a cook ladling broth, steaming bowls, hanging noren curtains, bottles and jars on shelves, warm paper lamps',
    ],
    hints: ['Eight stools, one pot, and a long day ending well', 'The pot has been simmering since morning'],
    banned: ['ramen', 'noodle', 'soup', 'bowl', 'broth'],
  },
  {
    id: 'lighthouse-cove', outdoor: true, times: ['golden', 'dusk', 'night'],
    titles: ['The keeper\'s cove', 'A light on the rocks'],
    scenes: [
      'a striped lighthouse on rocky cliffs above a small cove, a keeper\'s cottage with a garden, a rowing boat pulled up on the pebbles, waves breaking on rocks, tide pools',
    ],
    hints: ['Someone keeps a lamp burning for strangers', 'It turns all night and never gets dizzy'],
    banned: ['lighthouse', 'beam', 'keeper', 'tower'],
  },
  {
    id: 'flower-stall', seasons: ['spring', 'summer'], outdoor: true, times: ['morning', 'afternoon'],
    titles: ['Buckets of blooms', 'The flower seller\'s corner'],
    scenes: [
      'a street corner flower stall overflowing with buckets of tulips, roses, sunflowers and dahlias, a striped awning, a bicycle with a basket, a shop window behind',
    ],
    hints: ['Every colour you can name, in buckets', 'Sold by the bunch, wrapped in paper'],
    banned: ['flower', 'bloom', 'tulip', 'rose', 'florist'],
  },
  {
    id: 'snow-village', seasons: ['winter'], outdoor: true, times: ['afternoon', 'dusk', 'night'],
    titles: ['First snow on the village', 'Chimneys and footprints'],
    scenes: [
      'a small village in deep snow, timber houses with glowing windows and smoking chimneys, a sledge, a snowman, fir trees, footprints along a lane, a little church',
    ],
    hints: ['Footprints, chimneys, and windows like candles', 'Everything has gone soft and quiet'],
    banned: ['snow', 'winter', 'ice', 'frost', 'cold'],
  },
  {
    id: 'desert-caravan', seasons: 'none', outdoor: true, times: ['dawn', 'golden', 'dusk'],
    titles: ['The caravan at the oasis', 'Palms and patterned tents'],
    scenes: [
      'a caravan of camels resting at a desert oasis, patterned tents, palm trees around a pool, rugs and brass lamps, traders with baskets of dates and spices, dunes behind',
    ],
    hints: ['A long walk ends where the palms gather', 'Patterned cloth, brass, and cool shade at last'],
    banned: ['desert', 'camel', 'oasis', 'sand', 'dune'],
  },
  {
    id: 'potting-shed', outdoor: false, times: ['morning', 'afternoon', 'golden'],
    titles: ['The gardener\'s shed', 'Seedlings on the sill'],
    scenes: [
      'inside a cluttered garden potting shed, seedlings in trays on the windowsill, clay pots, hanging tools, seed packets with pictures, twine, a robin on the open door',
    ],
    hints: ['Small green things waiting for their turn outside', 'Twine, trowels and a robin watching'],
    banned: ['garden', 'shed', 'seed', 'pot', 'plant'],
  },
  {
    id: 'carousel-fair', seasons: ['summer', 'autumn'], outdoor: true, times: ['golden', 'dusk', 'night'],
    titles: ['The fair comes to town', 'Round and round'],
    scenes: [
      'a vintage funfair with a painted carousel of horses, a Ferris wheel, striped tents, candy floss stalls, strings of bulbs and a crowd, all lit up',
    ],
    hints: ['Painted ponies that never leave the circle', 'The music stops, the lights stay on'],
    banned: ['fair', 'carousel', 'horse', 'ride', 'wheel'],
  },
  {
    id: 'tea-terraces', seasons: ['spring', 'summer'], outdoor: true, times: ['dawn', 'morning', 'afternoon'],
    titles: ['The hill of green rows', 'Picking season'],
    scenes: [
      'steep tea plantation terraces on misty hills, pickers with baskets among the bright green rows, a small pavilion, winding paths, wooded hills close behind',
    ],
    hints: ['A hillside combed into neat green rows', 'Picked by hand, one tip at a time'],
    banned: ['tea', 'plantation', 'terrace', 'leaf'],
  },
  {
    id: 'clockmaker', outdoor: false, times: ['afternoon', 'golden', 'dusk'],
    titles: ['The clockmaker\'s workshop', 'A hundred ticks'],
    scenes: [
      'a cluttered clockmaker\'s workshop, walls covered with clocks of every shape, a workbench with tiny gears, magnifying lamp and tools, cuckoo clocks, a cat on a stool',
    ],
    hints: ['A hundred hearts, all beating slightly apart', 'Tiny wheels on a very tidy bench'],
    banned: ['clock', 'watch', 'gear', 'time', 'tick'],
  },
  {
    id: 'cliff-village', seasons: ['spring', 'summer', 'autumn'], outdoor: true, times: DAY,
    titles: ['Houses on the cliff', 'Steps down to the sea'],
    scenes: [
      'a Mediterranean village of colourful houses stacked up a cliff, stairways, bougainvillea, laundry lines, small boats in the bay below, terraces with lemon trees',
    ],
    hints: ['Every home is the neighbour\'s roof', 'Laundry, lemons, and a lot of steps'],
    banned: ['cliff', 'village', 'sea', 'house'],
  },
  {
    id: 'woodland-picnic', seasons: ['spring', 'summer', 'autumn'], outdoor: true, times: ['morning', 'afternoon', 'golden'],
    titles: ['A picnic in the wood', 'The clearing'],
    scenes: [
      'a picnic in a sunlit woodland clearing, a checked blanket with a basket, teapot, sandwiches and berries, mushrooms and ferns, a stream, deer watching from the trees',
    ],
    hints: ['Lunch is served on the grass, guests have antlers', 'A clearing where the light comes down in pieces'],
    banned: ['picnic', 'wood', 'forest', 'basket', 'blanket'],
  },
  {
    id: 'record-shop', outdoor: false, times: ['afternoon', 'dusk'],
    titles: ['Crates of old records', 'Side B'],
    scenes: [
      'a small vintage record shop, crates of vinyl records, colourful album sleeves on the walls, a turntable on the counter, plants, posters, a listening booth',
    ],
    hints: ['Flick through the crates for the song you forgot', 'Round, black, and full of songs'],
    banned: ['record', 'vinyl', 'album', 'turntable'],
  },
  {
    id: 'orchard-harvest', seasons: ['autumn'], outdoor: true, times: ['morning', 'afternoon', 'golden'],
    titles: ['Harvest in the orchard', 'Baskets and ladders'],
    scenes: [
      'an apple orchard at harvest, ladders against laden trees, wooden crates of red and green apples, a horse and cart, pickers, a farmhouse and barn among the trees',
    ],
    hints: ['Ladders in the branches and crates filling up', 'Ripe and ready, row after row'],
    banned: ['apple', 'orchard', 'harvest', 'fruit'],
  },
  {
    id: 'observatory', outdoor: true, times: ['dusk', 'night'],
    titles: ['The domed roof on the hill', 'Watching the sky'],
    scenes: [
      'a small old observatory on a wooded hill at night, its dome open with a brass telescope, a lit doorway, a winding path, pine trees, a sky full of stars, moon and the milky way',
    ],
    hints: ['A dome that opens to look up', 'Someone is counting tonight'],
    banned: ['observatory', 'telescope', 'star', 'astronom'],
  },
  {
    id: 'cat-cafe', outdoor: false, times: ['morning', 'afternoon'],
    titles: ['A café full of cats', 'Coffee, and company'],
    scenes: [
      'a cosy cafe full of cats, cats on cushions, shelves, window sills and climbing towers, cups of coffee and cake on small tables, plants, a sunny window',
    ],
    hints: ['Every drink comes with a purring audience', 'Every chair is already somebody\'s'],
    banned: ['cat', 'cafe', 'café', 'coffee', 'kitten'],
  },
  {
    id: 'pond-boats', seasons: ['spring', 'summer', 'autumn'], outdoor: true, times: ['morning', 'afternoon', 'golden'],
    titles: ['Sailing day at the pond', 'Little sails'],
    scenes: [
      'children sailing small model boats on a park pond, ducks, a fountain, a bandstand, flower beds, people on benches, big leafy trees all around',
    ],
    hints: ['Tiny fleets race across a very small sea', 'The local birds are not impressed'],
    banned: ['pond', 'boat', 'sail', 'park', 'duck'],
  },
  {
    id: 'mushroom-forest', seasons: ['autumn'], outdoor: true, times: ['morning', 'golden', 'dusk'],
    titles: ['The mushroom wood', 'Small doors in the moss'],
    scenes: [
      'a magical forest floor with giant mushrooms, tiny doors and windows in the stalks, mossy logs, ferns, snails, fireflies and toadstool lamps, a winding path',
    ],
    hints: ['Somebody very small lives behind that door', 'Moss, caps and little lit windows'],
    banned: ['mushroom', 'toadstool', 'forest', 'fung'],
  },
  {
    id: 'rooftop-garden', seasons: ['summer', 'autumn'], outdoor: true, times: ['golden', 'dusk'],
    titles: ['A garden above the city', 'Roofs and tomatoes'],
    scenes: [
      'a lush rooftop garden in a city, raised beds of vegetables and herbs, fairy lights, deckchairs, a water tank, chimneys and neighbouring rooftops and towers all around',
    ],
    hints: ['Tomatoes ripening five floors up', 'Chimneys for neighbours, herbs for company'],
    banned: ['roof', 'garden', 'city', 'vegetable'],
  },
  {
    id: 'kitchen-jam', outdoor: false, times: ['morning', 'afternoon'],
    titles: ['Jam-making day', 'Jars on the table'],
    scenes: [
      'a farmhouse kitchen on jam-making day, a big copper pan bubbling on the stove, bowls of strawberries and plums, rows of jars with gingham lids, a dresser of plates',
    ],
    hints: ['Something sweet is bubbling on the stove', 'Rows of glass waiting for their lids'],
    banned: ['jam', 'jar', 'kitchen', 'fruit', 'berr'],
  },
  {
    id: 'ice-rink', seasons: ['winter'], outdoor: true, times: ['afternoon', 'dusk', 'night'],
    titles: ['Skating on the square', 'Round the rink'],
    scenes: [
      'an outdoor skating rink in a town square, skaters in scarves and hats, a decorated tree, market stalls with lights around the edge, old buildings with lit windows',
    ],
    hints: ['Everyone is going round, nobody is in a hurry', 'Scarves flying, blades humming'],
    banned: ['skat', 'ice', 'rink', 'winter'],
  },
  {
    id: 'tram-hill', outdoor: true, times: DAY,
    titles: ['The tram up the hill', 'Yellow on the cobbles'],
    scenes: [
      'a yellow vintage tram climbing a steep cobbled street, tiled houses, balconies with plants, a small cafe, people on the steps, laundry above the street',
    ],
    hints: ['It climbs every ten minutes and never complains', 'Rattling up the old stones'],
    banned: ['tram', 'street', 'cobble', 'hill'],
  },
  {
    id: 'beach-huts', seasons: ['summer'], outdoor: true, times: ['morning', 'afternoon', 'golden'],
    titles: ['A row of beach huts', 'Deckchair weather'],
    scenes: [
      'a row of brightly painted beach huts above a pebble beach, deckchairs, windbreaks, buckets and spades, an ice cream van, sailing boats on the water',
    ],
    hints: ['A row of little doors in every colour, facing the waves', 'Buckets, spades and stripes'],
    banned: ['beach', 'hut', 'sea', 'sand', 'seaside'],
  },
  {
    id: 'puppet-theatre', outdoor: false, times: ['afternoon', 'dusk'],
    titles: ['The puppet theatre', 'Strings and curtains'],
    scenes: [
      'a small old puppet theatre, a painted stage with red curtains, marionettes on strings, children on benches, painted scenery of a castle, backstage puppets hanging on hooks',
    ],
    hints: ['The actors are made of wood and string', 'The curtain rises on a very small world'],
    banned: ['puppet', 'theatre', 'theater', 'stage', 'marionette'],
  },
  {
    id: 'rice-fields-storks', seasons: ['spring', 'summer'], outdoor: true, times: ['dawn', 'morning', 'golden'],
    titles: ['Wading birds in the paddies', 'Mirrors in the fields'],
    scenes: [
      'flooded rice paddies reflecting the light, white storks and herons wading, a farmer in a straw hat, a small shrine, bamboo groves and a farmhouse close by',
    ],
    hints: ['Long legs wading through mirrors', 'The fields are full of reflections today'],
    banned: ['rice', 'paddy', 'paddies', 'stork', 'heron', 'bird'],
  },
  {
    id: 'castle-library', outdoor: false, times: ['afternoon', 'golden', 'night'],
    titles: ['The great reading room', 'Ladders and globes'],
    scenes: [
      'a grand old library in a castle, tall wooden shelves with rolling ladders, globes, a fireplace, armchairs, reading lamps, stained glass windows, a sleeping dog',
    ],
    hints: ['Ladders lead to the highest shelves', 'Quiet, please: the globes are thinking'],
    banned: ['library', 'book', 'shelf', 'read', 'castle'],
  },
];

export const TIME_LIGHT: Record<Time, string[]> = {
  dawn: ['at dawn, soft pink and gold first light, long gentle shadows', 'just after sunrise, pale warm light and a little mist'],
  morning: ['in fresh morning light, clear and bright', 'on a bright morning with crisp shadows'],
  afternoon: ['in warm afternoon sunshine', 'on a lazy afternoon with dappled light'],
  golden: ['at golden hour, low honey-coloured sunlight and long shadows', 'in the warm glow just before sunset'],
  dusk: ['at dusk, blue twilight with warm lit windows', 'in the violet evening as the lights come on'],
  night: ['at night, lit by warm lamps and glowing windows against a deep blue night', 'late in the evening, pools of lamplight and deep shadows'],
};
