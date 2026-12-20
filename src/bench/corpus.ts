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
];
