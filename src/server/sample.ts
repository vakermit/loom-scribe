import type { SeedSpec } from "./seed.ts";

/** A small invented world for trying the app. The benchmark keeps its own frozen copy in src/bench/world.ts. */
export const SAMPLE_WORLD = {
  name: "Greywick Light",
  templateId: "full-rpg",
  player: "Tom Arden",
  premise:
    "Greywick Light is a lighthouse on a tidal rock, cut off from the mainland for six hours either side of high water. Tom Arden, a surveyor for the harbour board, has rowed out to find out why the lamp was dark for one night last week. The tone is a damp, uneasy mystery. People on the rock keep things back, but the truth comes out a piece at a time when Tom presses or catches someone out.",
  /** The first passage of the story. It also shows the model the person and tense to keep writing in. */
  opening:
    "The tide had turned by the time Tom Arden hauled his boat onto the landing stage, and the climb up the rock left him with wet cuffs and a grazed palm. The kitchen at the foot of Greywick Light was warm, and smelled of coal smoke and stewed tea.\n\n" +
    "Mara Venn did not get up. She sat with her back to the range, the keeper's log shut on the table under her scarred left hand, and looked him over the way a person looks over weather. The brass key to the lamp room hung at her belt.\n\n" +
    '"Board man," she said. It was not a question. "You\'ll have come about Tuesday."',
  entities: [
    {
      type: "location",
      name: "Landing Stage",
      data: {
        description: "A weed-slick stone platform at the foot of the rock, with iron rings for mooring.",
        exits: ["Keeper's Kitchen"],
      },
    },
    {
      type: "location",
      name: "Keeper's Kitchen",
      data: {
        description: "A round room at the base of the tower: a black range, a scrubbed table, one small window facing the mainland.",
        exits: ["Landing Stage", "Lamp Room"],
      },
    },
    {
      type: "location",
      name: "Lamp Room",
      data: {
        description: "The glass-walled room at the top of the tower, housing the great lens on its clockwork turntable.",
        exits: ["Keeper's Kitchen"],
      },
    },
    {
      type: "character",
      name: "Tom Arden",
      data: {
        description: "A harbour board surveyor in his thirties, methodical and politely stubborn.",
        pronouns: "he",
        appearance: { hair: "brown, cropped short", eyes: "hazel", build: "lean" },
        outfit: "oilskin coat over a tweed suit",
        status: "alive",
        location: "Keeper's Kitchen",
      },
    },
    {
      type: "character",
      name: "Mara Venn",
      data: {
        description: "Keeper of Greywick Light for nineteen years. Proud, sparing with words, and a poor liar.",
        pronouns: "she",
        appearance: { hair: "white, in a single long braid", eyes: "grey", build: "tall and spare", marks: "burn scar across the back of her left hand" },
        outfit: "a man's wool jersey and sea boots",
        personality: ["guarded", "dry", "proud of the light"],
        speech: "Short sentences, no wasted words. Calls everyone by their surname.",
        voice: ["Lamp was lit. That was my end of it, Arden.", "Ask the sea. It kept better records than I did.", "Tea, if you wanted it. Kettle's there."],
        mood: "wary",
        wants: "to get Arden off the rock before he learned about the boat; tired, all the same, of carrying it alone",
        status: "alive",
        location: "Keeper's Kitchen",
        relationships: { "Tom Arden": "sees him as a board man sent to find fault" },
        // In the order she would let them go: a secret is given up one piece at a time.
        secrets: [
          "The lamp did not fail on Tuesday. She put it out herself and sat in the dark beside it until dawn.",
          "She did it to keep a boat off the rock: Ilse Brandt's brother Jory, running brandy in without lights, with revenue men waiting for him at the landing stage.",
          "She tore Tuesday's page out of the log and burned it in the range.",
        ],
      },
    },
    {
      type: "character",
      name: "Ilse Brandt",
      data: {
        description: "The harbour pilot who brings supplies out to the rock, and Mara's only regular visitor.",
        pronouns: "she",
        appearance: { hair: "black, pinned under a cap", eyes: "brown", build: "short and broad-shouldered" },
        personality: ["cheerful", "talkative", "sharper than she lets on"],
        speech: "Runs her sentences together and laughs at her own remarks.",
        voice: [
          "Oh, you were the one from the mainland, then, well, sit, sit, you looked half drowned coming up those steps, ha!",
          "I said to Jory, I said, nobody rowed out in that, and did he listen, did he ever.",
        ],
        mood: "cheerful",
        wants: "to keep her brother's name out of it, without leaving Mara to take the blame alone",
        status: "alive",
        location: "Landing Stage",
        relationships: { "Mara Venn": "fond of her, and protective" },
        secrets: ["The boat on Tuesday night was her brother Jory's. She knows what Mara did for him and has told no one."],
      },
    },
    {
      type: "item",
      name: "Brass Key",
      data: { description: "A heavy brass key to the lamp room door.", holder: "Mara Venn" },
    },
    {
      type: "item",
      name: "Keeper's Log",
      data: {
        description: "A leather-bound logbook recording every night the lamp is lit.",
        state: "one page has been torn out",
        location: "Keeper's Kitchen",
      },
    },
    {
      type: "plot_thread",
      name: "The dark night",
      data: {
        summary: "The lamp was unlit for one night last week and the log page for that night is missing.",
        status: "active",
      },
    },
    {
      type: "plot_thread",
      name: "The boat with no lights",
      data: { summary: "Something was on the water that night that Mara did not want guided in.", status: "foreshadowed" },
    },
    { type: "clock", name: "Now", data: { day: "Day 1", time_of_day: "afternoon" } },
    {
      type: "lore",
      name: "The harbour board",
      data: {
        text: "The harbour board pays the keeper and can dismiss her. It has wanted to replace Greywick with an automatic lamp for years.",
        keywords: ["board", "dismiss", "automatic lamp"],
      },
    },
  ] as SeedSpec[],
};
