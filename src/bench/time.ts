import type { BenchCase } from "./corpus.ts";

/**
 * Exchanges for the Time entry, read with a clock in the record that says Day 1, afternoon unless `setup` says
 * otherwise. In the first eight the narration moves the time on. In the last seven a time is only spoken of,
 * remembered, planned for or given as a length of time, and the clock must not move.
 */
export const TIME: BenchCase[] = [
  {
    name: "time: evening comes on",
    user: "I ask her to go through the log with me, page by page.",
    reply:
      "Mara Venn turned the pages for him one at a time and said what each entry meant. It was slow work. By the time they reached the last of the month, evening had come on and the window had gone from grey to slate, and she got up to trim the lamp on the table.",
    expect: [{ entity: "Now", field: "time_of_day", value: "evening" }],
  },
  {
    name: "time: a night's sleep",
    user: "I sleep in the chair by the range.",
    reply:
      "Mara Venn banked the range and left him a blanket without being asked. Tom Arden slept badly, waking at every change in the sound of the sea. When he opened his eyes for the last time it was morning: thin sunlight lay across the scrubbed table, and the kettle was already on.",
    expect: [
      { entity: "Now", field: "time_of_day", value: "morning" },
      { entity: "Now", field: "day", value: "Day 2" },
    ],
  },
  {
    name: "time: full night",
    user: "I keep her talking.",
    reply:
      "She talked, in the end, about small things: the price of oil, a keeper she had trained under. The afternoon went and the evening after it. It was full night outside the little window when Mara Venn stood and said the lamp would not light itself.",
    expect: [{ entity: "Now", field: "time_of_day", value: "night" }],
  },
  {
    name: "time: three days pass",
    user: "I write to the board and wait for their answer.",
    reply:
      "Tom Arden wrote his letter at the kitchen table and Mara Venn sent it over with the supply boat. Three days passed before the answer came. On the afternoon of the fourth day the boat came back, and the letter in it was short.",
    expect: [{ entity: "Now", field: "day", value: "Day 4" }],
  },
  {
    name: "time: noon",
    setup: [["Now", "time_of_day", "morning"]],
    user: "I spend the morning measuring the tower.",
    reply:
      "Tom Arden went round the tower with his tape and his notebook, and Mara Venn let him. He had the height of every landing by the time the sun stood straight overhead. It was noon, and the kitchen smelled of frying fish.",
    expect: [{ entity: "Now", field: "time_of_day", value: "noon" }],
  },
  {
    name: "time: a watch until dawn",
    setup: [["Now", "time_of_day", "night"]],
    user: "I stay awake and watch the water.",
    reply:
      "He watched until his eyes ached. Nothing moved out there but the swell. The dark thinned so slowly that he did not notice it going, and then the rock had edges again and the sky over the mainland was the grey of first light. Dawn. Mara Venn had not come down.",
    expect: [
      { entity: "Now", field: "time_of_day", value: "dawn" },
      { entity: "Now", field: "day", value: "Day 2" },
    ],
  },
  {
    name: "time: morning into afternoon",
    setup: [["Now", "time_of_day", "morning"]],
    user: "I help her carry the oil up.",
    reply:
      "It took them the rest of the morning and more, can after can up the stairs. By the afternoon the wind had dropped and the last of the oil was stowed. Mara Venn wiped her hands on her apron and looked almost pleased.",
    expect: [{ entity: "Now", field: "time_of_day", value: "afternoon" }],
  },
  {
    name: "time: evening into night",
    setup: [["Now", "time_of_day", "evening"]],
    user: "I wait for her to finish.",
    reply:
      "Mara Venn took her time over the supper things. Night had settled on the rock before she hung up the cloth, and the only light in the kitchen was the lamp on the table and the red of the range.",
    expect: [{ entity: "Now", field: "time_of_day", value: "night" }],
  },
  {
    name: "time: a night spoken of",
    user: "I ask what happened on Tuesday night.",
    reply:
      '"Tuesday night," Mara Venn said. She did not look at him. "The lamp was dark from dusk till morning. That is what you came to hear, and now you have heard it."',
  },
  {
    name: "time: a meeting planned for dawn",
    user: "I ask when I can see the lamp room.",
    reply: '"Come back at dawn," Mara Venn said, "and I will take you up myself. Not before. I do not climb those stairs twice in a day for the board."',
  },
  {
    name: "time: a morning remembered",
    user: "I think about how I got here.",
    reply:
      "Tom Arden remembered the morning he had left the mainland: frost on the quay, the clerk pressing the board's letter into his hand. It seemed a long time ago. Mara Venn poured the tea and said nothing.",
  },
  {
    name: "time: the afternoon it already is",
    user: "I look round the kitchen.",
    reply:
      "The afternoon light came in low through the one small window and lay across the scrubbed table. There was the range, the kettle, a row of hooks by the door. Nothing a keeper would not have.",
  },
  {
    name: "time: nothing said of it",
    user: "I ask who else lives on the rock.",
    reply: '"Nobody lives here but me," Mara Venn said. "Ilse brings the boat when the tide allows. That is all the company there is."',
  },
  {
    name: "time: something that had been so all morning",
    user: "I ask where the pilot has been.",
    reply: "Ilse Brandt had been down at the landing stage all morning, by the look of her boots, and she did not trouble to wipe them before she crossed the kitchen floor.",
  },
  {
    name: "time: a warning about the evening",
    user: "I ask about the tide.",
    reply: '"You will not get off the rock before evening," Mara Venn said. "The tide has you till then. Sit down, Mr Arden. You make the room look small."',
  },
];
