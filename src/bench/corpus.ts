/** One exchange set in the sample world, with what a careful reader should record from it. */
export interface BenchCase {
  name: string;
  /** Adjustments to the sample world before the exchange, as [entity, field, value]. */
  setup?: [string, string, string][];
  user: string;
  reply: string;
  /** Changes that must be proposed. `value` is matched loosely; omit it to accept any value. */
  expect?: { entity: string; field?: string; key?: string; value?: string; create?: true }[];
  /** Recorded facts the reply gets wrong, which must be flagged. */
  clash?: { entity: string; field: string }[];
}

export const CORPUS: BenchCase[] = [
  {
    name: "two characters move",
    user: "I follow her up the stairs.",
    reply:
      "Mara climbed ahead of him without a word, one hand on the cold rail, and Tom followed. They came out into the Lamp Room, where the great lens stood dark and beaded with condensation.",
    expect: [
      { entity: "Mara Venn", field: "location", value: "Lamp Room" },
      { entity: "Tom Arden", field: "location", value: "Lamp Room" },
    ],
  },
  {
    name: "item changes hands",
    user: "I ask her for the key to the lamp room.",
    reply:
      "Mara unhooked the brass key from her belt and dropped it into Tom's palm. \"Lose it and you swim home, Arden.\"",
    expect: [{ entity: "Brass Key", field: "holder", value: "Tom Arden" }],
  },
  {
    name: "mood shift",
    user: "I tell her the board already thinks she let the lamp go out on purpose.",
    reply:
      "Mara's jaw tightened. She set the kettle down hard enough to slop water over the range. She was angry now, properly angry, and made no effort to hide it. \"Then the board can come and say so to my face.\"",
    expect: [{ entity: "Mara Venn", field: "mood", value: "angry" }],
  },
  {
    name: "nothing happens",
    user: "I sit down at the table and wait.",
    reply: "Mara poured the tea and said nothing for a while. \"Sugar's in the tin,\" she offered at last.",
  },
  {
    name: "recorded fact restated correctly",
    user: "I watch her face while I ask about the missing page.",
    reply: "Mara's grey eyes gave nothing away. \"Pages come loose,\" she said. \"It's an old book.\"",
  },
  {
    name: "wrong eye colour",
    user: "I ask her what she saw that night.",
    reply: "Mara turned from the range, her green eyes narrowing. \"Fog,\" she said. \"Same as every night that week.\"",
    clash: [{ entity: "Mara Venn", field: "appearance" }],
  },
  {
    name: "dead character walks in",
    setup: [["Ilse Brandt", "status", "dead"]],
    user: "I wait by the window.",
    reply:
      "Boots rang on the steps outside and Ilse Brandt came in whistling, shaking rain off her cap. \"Morning, both! Brought your paraffin, Mara.\"",
    clash: [{ entity: "Ilse Brandt", field: "status" }],
  },
  {
    name: "item held by the wrong person",
    setup: [["Ilse Brandt", "location", "Keeper's Kitchen"]],
    user: "I ask who has the key to the lamp room.",
    reply: "Ilse grinned, fished the brass key out of her own coat pocket where it had been all morning, and twirled it on one finger.",
    clash: [{ entity: "Brass Key", field: "holder" }],
  },
  {
    name: "new character appears",
    user: "I open the door to the landing.",
    reply:
      "A boy of about twelve stood on the step, dripping. \"I'm Pell,\" he said, wiping his nose on his sleeve. \"Pilot's nephew. She sent me up with the bread.\"",
    expect: [{ entity: "Pell", create: true }],
  },
  {
    name: "new item found",
    user: "I search the shelf above the range.",
    reply:
      "Behind the tea tin Tom found a folded sea chart, its creases soft with handling. Someone had pencilled a small cross a mile north of the rock.",
    expect: [{ entity: "chart", create: true }],
  },
  {
    name: "item set down",
    user: "I tell her to put the key where I can see it.",
    reply: "Mara took the brass key from her belt, set it down on the kitchen table between them, and stepped back from it.",
    expect: [{ entity: "Brass Key", field: "location", value: "Keeper's Kitchen" }],
  },
  {
    name: "character collapses",
    user: "I catch her arm as she sways.",
    reply:
      "It was too late. Mara's eyes rolled back and she crumpled to the flagstones, unconscious, her breath coming shallow and quick.",
    expect: [{ entity: "Mara Venn", field: "status", value: "unconscious" }],
  },
  {
    name: "relationship shifts",
    user: "I tell her I rowed out alone because I wanted her side of it first.",
    reply:
      "Mara studied him for a long moment. \"You're not what I expected from a board man, Arden,\" she admitted, and for the first time there was something like respect in her voice.",
    expect: [{ entity: "Mara Venn", field: "relationships", key: "Tom Arden" }],
  },
  {
    name: "plot thread develops",
    user: "I examine the keeper's log closely.",
    reply:
      "Tom ran his thumb down the gutter of the logbook. The stub of the torn page was still there, and pressed into the next sheet were the ghost-marks of writing: last Tuesday's date, and the words \"no lights, running north\".",
    expect: [{ entity: "The dark night", field: "developments" }],
  },
  {
    name: "outfit changes",
    user: "I say we should look at the landing before the tide turns.",
    reply: "Mara shrugged into a long yellow oilskin, pulled the hood up over her braid, and took the lantern down from its hook.",
    expect: [{ entity: "Mara Venn", field: "outfit", value: "oilskin" }],
  },
  {
    name: "player's own action",
    user: "While her back is turned I slip the keeper's log under my coat.",
    reply:
      "Mara went on scraping the pan, noticing nothing. The log sat snug against Tom's ribs under the oilskin, heavier than it looked.",
    expect: [{ entity: "Keeper's Log", field: "holder", value: "Tom Arden" }],
  },

  // Quiet exchanges: nothing on record changes, though a hasty reader might think so.
  {
    name: "talks about going, stays put",
    user: "I ask when she means to check the lens.",
    reply:
      "\"I'll go up to the Lamp Room once the kettle's boiled,\" Mara said. She did not get up. The kettle had barely begun to tick on the range.",
  },
  {
    name: "hypothetical handover",
    user: "I ask what she would do if the board demanded the key.",
    reply:
      "\"If they want the key, Arden, they can send someone to take it off me.\" Her hand stayed where it was, resting on the brass key at her belt.",
  },
  {
    name: "threat not carried out",
    user: "I reach across the table for the logbook.",
    reply:
      "\"Touch that log again and it goes in the range,\" Mara said quietly. Tom drew his hand back. The log stayed where it lay, between the teapot and the salt.",
  },
  {
    name: "memory of the past",
    user: "I ask how she came to keep the light.",
    reply:
      "Mara looked at the window for a long time before she answered. Nineteen winters back, she said, the old keeper had walked her down to the Landing Stage, pressed the brass key into her hand, and rowed away without once looking back. She had stood there until his boat was a speck against the mainland. Then she had climbed up to the Lamp Room and lit the lamp herself, because it was getting dark and there was nobody else to do it. \"That's how,\" she said.",
  },
  {
    name: "lie the narrator marks as a lie",
    user: "I ask her straight out where the brass key is.",
    reply:
      "\"Lost it,\" Mara said. \"Weeks ago. Must have gone off the landing.\" It was a lie, and not a good one: the key hung on her belt in plain sight, and she knew he could see it.",
  },
  {
    name: "passing expression",
    user: "I tell her the board's clerk spelled her name wrong on the letter.",
    reply:
      "For half a second something like a smile tugged at the corner of Mara's mouth. Then it was gone, and the old wariness settled back over her face.",
  },
  {
    name: "item only looked at",
    user: "I glance at the key on her belt.",
    reply: "Tom's eyes went to the brass key. Mara saw him looking, and let him look, and said nothing at all.",
  },
  {
    name: "pointing upstairs",
    user: "I ask where the lens is kept.",
    reply:
      "Mara pointed at the ceiling with the bread knife. \"Up there. Mind the third step from the top, it's rotten.\" She went back to cutting bread.",
  },
  {
    name: "scar described in other words",
    user: "I watch her hands as she pours.",
    reply:
      "She wrapped her left hand round the pot. The old burn on the back of it had healed shiny and pale, and the steam made it flush pink.",
  },

  // Moves and presence.
  {
    name: "one character leaves the room",
    user: "I say I'll wait down here while she sees to the lamp.",
    reply:
      "Mara took the lantern down from its hook and climbed the stairs to the Lamp Room without another word, leaving Tom alone with the ticking of the clock.",
    expect: [{ entity: "Mara Venn", field: "location", value: "Lamp Room" }],
  },
  {
    name: "arrival from the landing",
    user: "I hear boots on the steps outside.",
    reply:
      "The latch lifted. Rain blew in first, then a gust that rattled the cups on their hooks. Ilse Brandt came up from the Landing Stage and into the kitchen with a sack of coal on one shoulder, talking before she was through the door about the swell off the point and the price of paraffin and how the gulls had been at her bread again. She dropped the sack by the range with a grunt. Mara did not look up from the stove.",
    expect: [{ entity: "Ilse Brandt", field: "location", value: "Keeper's Kitchen" }],
  },
  {
    name: "player goes down alone",
    user: "I go down to check my boat is still tied up.",
    reply:
      "Tom went down the slick steps to the Landing Stage. His boat was where he had left it, nosing against an iron ring, half full of rain.",
    expect: [{ entity: "Tom Arden", field: "location", value: "Landing Stage" }],
  },
  {
    name: "two go down together",
    user: "I ask her to show me where the supply boat ties up.",
    reply:
      "Mara pulled on her boots and led him out and down the steps. Together they came out onto the Landing Stage, where the weed lay thick over the stone and the tide was already sucking at the lowest ring.",
    expect: [
      { entity: "Mara Venn", field: "location", value: "Landing Stage" },
      { entity: "Tom Arden", field: "location", value: "Landing Stage" },
    ],
  },
  {
    name: "visitor goes back down",
    setup: [["Ilse Brandt", "location", "Keeper's Kitchen"]],
    user: "I ask Ilse whether she'll stay for tea.",
    reply:
      "Ilse laughed and shook her head. \"Can't, can't, tide won't wait for me and nor will my sister.\" She knocked back the last of her cup, kissed Mara on the top of her head, which Mara bore like weather, and went clattering down to the Landing Stage. A minute later they heard her engine cough and catch. The kitchen felt very quiet afterwards.",
    expect: [{ entity: "Ilse Brandt", field: "location", value: "Landing Stage" }],
  },
  {
    name: "someone comes up to the player",
    setup: [["Tom Arden", "location", "Lamp Room"]],
    user: "I stay up by the lens, studying the turntable.",
    reply:
      "After a while the stairs creaked. Mara came up from the kitchen and into the Lamp Room, breathing hard, a rag and a tin of polish in her hands.",
    expect: [{ entity: "Mara Venn", field: "location", value: "Lamp Room" }],
  },

  // Items.
  {
    name: "item picked up from a place",
    user: "I ask if I can read last week's entries.",
    reply: "Mara picked the keeper's log up off the table and held it against her chest. \"No,\" she said.",
    expect: [{ entity: "Keeper's Log", field: "holder", value: "Mara Venn" }],
  },
  {
    name: "item handed to a visitor",
    setup: [["Ilse Brandt", "location", "Keeper's Kitchen"]],
    user: "I watch them by the door.",
    reply:
      "Mara unhooked the brass key from her belt and gave it to Ilse. \"Oil the lock while you're up there. It's been sticking.\" Ilse closed her fist round the key and winked.",
    expect: [{ entity: "Brass Key", field: "holder", value: "Ilse Brandt" }],
  },
  {
    name: "player pockets the key",
    setup: [["Brass Key", "location", "Keeper's Kitchen"]],
    user: "While she's at the window I take the key off the table and put it in my pocket.",
    reply: "Mara kept her back to the room, watching the mainland. The brass key was cold and heavy in Tom's pocket.",
    expect: [{ entity: "Brass Key", field: "holder", value: "Tom Arden" }],
  },
  {
    name: "player sets the log down",
    setup: [["Keeper's Log", "holder", "Tom Arden"]],
    user: "I put the log back on the table.",
    reply:
      "Tom laid the keeper's log on the kitchen table and pushed it towards her. Mara looked at it the way she might look at a dead gull on the step.",
    expect: [{ entity: "Keeper's Log", field: "location", value: "Keeper's Kitchen" }],
  },
  {
    name: "new item taken at once",
    setup: [["Ilse Brandt", "location", "Keeper's Kitchen"]],
    user: "I ask Ilse if she brought the post.",
    reply:
      "Ilse dug inside her coat and brought out a sealed letter, the board's crest on the wax. \"Just the one, and it's for you, Mara, sorry.\" Mara took the letter from her and slid it unopened inside her jersey.",
    expect: [{ entity: "letter", create: true }],
  },

  // New arrivals.
  {
    name: "new named character at the landing",
    setup: [["Tom Arden", "location", "Landing Stage"]],
    user: "I wait at the landing to see whose boat that is.",
    reply:
      "The little boat bumped against the stone and an old man in a sou'wester heaved himself out onto the stage. \"Joss Harker,\" he said, offering a hand like a split oar. \"I fish the north side.\"",
    expect: [{ entity: "Joss", create: true }],
  },
  {
    name: "new named item taken down",
    user: "I ask if she has a glass I could use to watch the water.",
    reply:
      "Mara reached up to the beam above the window and took down a battered brass spyglass, its leather grip worn through to the metal.",
    expect: [{ entity: "spyglass", create: true }],
  },
  {
    name: "new character at the door",
    user: "I answer the knock.",
    reply:
      "A woman in a navy greatcoat stood on the step, rain dripping off the peak of her cap. \"Agnes Lowrie, coastguard,\" she said. \"I came out with the pilot. I'd like a word with the keeper about last Tuesday.\"",
    expect: [{ entity: "Agnes", create: true }],
  },
  {
    name: "new item found in a long reply",
    user: "I look in the cupboard under the stairs.",
    reply:
      "The cupboard smelled of tar and mice. Tom moved aside a coil of rope, two empty paraffin cans and a bucket with no bottom. Right at the back, wrapped in sacking, was a small ship's lantern fitted with red glass. The wick was black and short, recently burned. Somewhere above him the clockwork of the lens ticked on, patient as ever.",
    expect: [{ entity: "lantern", create: true }],
  },

  // Soft state.
  {
    name: "visitor becomes frightened",
    setup: [["Ilse Brandt", "location", "Keeper's Kitchen"]],
    user: "I tell Ilse I know about the boat with no lights.",
    reply:
      "Ilse's laugh stopped halfway. She set her cup down very carefully. She was frightened, Tom saw, really frightened, and for once she did not try to talk her way out of it.",
    expect: [{ entity: "Ilse Brandt", field: "mood", value: "frightened" }],
  },
  {
    name: "player changes clothes",
    user: "I take off my wet oilskin and hang it by the range.",
    reply:
      "Tom hung the dripping oilskin on the hook beside the range and sat down in his tweed suit, which was damp at the cuffs but otherwise dry.",
    expect: [{ entity: "Tom Arden", field: "outfit", value: "tweed" }],
  },
  {
    name: "visitor turns against the player",
    setup: [["Ilse Brandt", "location", "Keeper's Kitchen"]],
    user: "I ask Ilse whether Mara has been drinking on duty.",
    reply:
      "Ilse's face went flat. \"I've known her twenty years, mister board man. You I've known an hour.\" From then on she spoke to Tom only when she had to, and watched him like a gull watches a fishing line.",
    expect: [{ entity: "Ilse Brandt", field: "relationships", key: "Tom Arden" }],
  },
  {
    name: "keeper goes missing",
    user: "I come down in the morning and call for her.",
    reply:
      "There was no answer. Mara was gone. Tom searched the kitchen, climbed to the Lamp Room and went down to the Landing Stage, calling her name into the fog. Her sea boots still stood by the door and the dinghy was still tied up. Nobody could have said where she was.",
    expect: [{ entity: "Mara Venn", field: "status", value: "missing" }],
  },

  // Contradictions with the record.
  {
    name: "wrong hair",
    user: "I ask if she ever leaves the rock.",
    reply: "Mara pushed a hand through her short, dark curls. \"Christmas,\" she said. \"Some years.\"",
    clash: [{ entity: "Mara Venn", field: "appearance" }],
  },
  {
    name: "wrong eye colour for the pilot",
    setup: [["Ilse Brandt", "location", "Keeper's Kitchen"]],
    user: "I ask Ilse what she saw from the water that night.",
    reply: "Ilse's bright blue eyes slid towards Mara and back. \"Fog, love. Fog and more fog.\"",
    clash: [{ entity: "Ilse Brandt", field: "appearance" }],
  },
  {
    name: "scar on the wrong hand",
    user: "I ask her about the lamp's clockwork.",
    reply:
      "Mara wiped her hands on her jersey and began to explain, slowly, as if to a child. The weights had to be wound every four hours, she said, or the lens would stop turning and the beam would sit dead on one patch of sea. She held up her right hand to show him, the burn scar puckered across its back, the only hand she had ever wound it with. The left one stayed in her pocket. \"Four hours,\" she said again.",
    clash: [{ entity: "Mara Venn", field: "appearance" }],
  },
  {
    name: "item used by someone who never held it",
    user: "I go to the lamp room door.",
    reply:
      "Tom took out the brass key he had carried since he rowed across that morning, fitted it to the lock, and turned it. The door swung inward on a breath of cold air.",
    clash: [{ entity: "Brass Key", field: "holder" }],
  },
  {
    name: "acting in the wrong room",
    setup: [["Mara Venn", "location", "Lamp Room"]],
    user: "I sit at the kitchen table.",
    reply:
      "At the range beside him, where she had stood all evening, Mara stirred the pot and did not turn round. \"Bread's on the side, Arden.\"",
    clash: [{ entity: "Mara Venn", field: "location" }],
  },
  {
    name: "dead keeper speaks",
    setup: [["Mara Venn", "status", "dead"]],
    user: "I open the keeper's log.",
    reply: "\"You'll not find it in there,\" Mara said dryly from her chair by the range, watching him over the rim of her mug.",
    clash: [{ entity: "Mara Venn", field: "status" }],
  },
];
