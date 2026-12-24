// The common emoji short names. jiraiya passes a bare `:name:` through without
// its character, so the preview has to know it. An unlisted name shows as text.
const TABLE = `
smile 😄|smiley 😃|grinning 😀|grin 😁|laughing 😆|satisfied 😆|sweat_smile 😅|joy 😂|rofl 🤣|blush 😊
slight_smile 🙂|slightly_smiling_face 🙂|upside_down 🙃|upside_down_face 🙃|wink 😉|relieved 😌|heart_eyes 😍
smiling_face_with_3_hearts 🥰|kissing_heart 😘|yum 😋|stuck_out_tongue 😛|stuck_out_tongue_winking_eye 😜
zany_face 🤪|face_with_raised_eyebrow 🤨|face_with_monocle 🧐|nerd 🤓|nerd_face 🤓|sunglasses 😎|star_struck 🤩
partying_face 🥳|smirk 😏|unamused 😒|disappointed 😞|pensive 😔|worried 😟|confused 😕|slight_frown 🙁|frowning 😦
persevere 😣|confounded 😖|tired_face 😫|weary 😩|pleading_face 🥺|cry 😢|sob 😭|triumph 😤|angry 😠|rage 😡
exploding_head 🤯|flushed 😳|hot_face 🥵|cold_face 🥶|scream 😱|fearful 😨|cold_sweat 😰|sweat 😓|hugging 🤗
hugging_face 🤗|thinking 🤔|thinking_face 🤔|shushing_face 🤫|lying_face 🤥|no_mouth 😶|neutral_face 😐
expressionless 😑|grimacing 😬|rolling_eyes 🙄|hushed 😯|astonished 😲|yawning_face 🥱|sleeping 😴|zipper_mouth 🤐
mask 😷|nauseated_face 🤢|sneezing_face 🤧|innocent 😇|cowboy 🤠|smiling_imp 😈|clown 🤡|poop 💩|ghost 👻|skull 💀
alien 👽|robot 🤖|robot_face 🤖|wave 👋|raised_hand ✋|ok_hand 👌|v ✌️|crossed_fingers 🤞|metal 🤘|point_left 👈
point_right 👉|point_up_2 👆|point_down 👇|point_up ☝️|thumbsup 👍|+1 👍|thumbsdown 👎|-1 👎|fist ✊|punch 👊
clap 👏|raised_hands 🙌|open_hands 👐|handshake 🤝|pray 🙏|writing_hand ✍️|muscle 💪|brain 🧠|eyes 👀|eye 👁️
shrug 🤷|facepalm 🤦|man_shrugging 🤷‍♂️|woman_shrugging 🤷‍♀️|man_facepalming 🤦‍♂️|woman_facepalming 🤦‍♀️
heart ❤️|orange_heart 🧡|yellow_heart 💛|green_heart 💚|blue_heart 💙|purple_heart 💜|black_heart 🖤|white_heart 🤍
broken_heart 💔|sparkling_heart 💖|100 💯|boom 💥|collision 💥|dizzy 💫|zzz 💤|speech_balloon 💬|thought_balloon 💭
star ⭐|star2 🌟|sparkles ✨|zap ⚡|fire 🔥|rainbow 🌈|sunny ☀️|cloud ☁️|umbrella ☔|snowflake ❄️|ocean 🌊|droplet 💧
seedling 🌱|evergreen_tree 🌲|four_leaf_clover 🍀|rose 🌹|sunflower 🌻|cactus 🌵|earth_africa 🌍|earth_americas 🌎
earth_asia 🌏|globe_with_meridians 🌐|dog 🐶|cat 🐱|bug 🐛|bee 🐝|butterfly 🦋|turtle 🐢|snail 🐌|unicorn 🦄|whale 🐳
penguin 🐧|snake 🐍|crab 🦀|tada 🎉|confetti_ball 🎊|balloon 🎈|gift 🎁|birthday 🎂|trophy 🏆|medal 🏅|first_place 🥇
second_place 🥈|third_place 🥉|dart 🎯|game_die 🎲|soccer ⚽|art 🎨|musical_note 🎵|coffee ☕|tea 🍵|beer 🍺|beers 🍻
champagne 🍾|pizza 🍕|cookie 🍪|cake 🍰|apple 🍎|popcorn 🍿|rocket 🚀|airplane ✈️|car 🚗|bike 🚲|ship 🚢|train 🚆
house 🏠|office 🏢|construction 🚧|rotating_light 🚨|checkered_flag 🏁|triangular_flag_on_post 🚩|computer 💻
desktop 🖥️|keyboard ⌨️|iphone 📱|telephone ☎️|bulb 💡|battery 🔋|electric_plug 🔌|floppy_disk 💾|camera 📷|tv 📺
mag 🔍|mag_right 🔎|lock 🔒|unlock 🔓|key 🔑|link 🔗|paperclip 📎|pushpin 📌|round_pushpin 📍|scissors ✂️|wrench 🔧
hammer 🔨|tools 🛠️|gear ⚙️|shield 🛡️|package 📦|mailbox 📫|email 📧|envelope ✉️|inbox_tray 📥|outbox_tray 📤|memo 📝
pencil 📝|pencil2 ✏️|book 📖|books 📚|notebook 📓|bookmark 🔖|clipboard 📋|calendar 📆|date 📅|file_folder 📁
open_file_folder 📂|page_facing_up 📄|newspaper 📰|bar_chart 📊|chart_with_upwards_trend 📈
chart_with_downwards_trend 📉|moneybag 💰|dollar 💵|credit_card 💳|hourglass ⌛|hourglass_flowing_sand ⏳|watch ⌚
alarm_clock ⏰|stopwatch ⏱️|bell 🔔|no_bell 🔕|loudspeaker 📢|mega 📣|test_tube 🧪|microscope 🔬|dna 🧬|pill 💊
white_check_mark ✅|check_mark ✅|heavy_check_mark ✔️|ballot_box_with_check ☑️|x ❌|cross_mark ❌
negative_squared_cross_mark ❎|warning ⚠️|exclamation ❗|heavy_exclamation_mark ❗|grey_exclamation ❕|question ❓
grey_question ❔|bangbang ‼️|interrobang ⁉️|no_entry ⛔|no_entry_sign 🚫|octagonal_sign 🛑|recycle ♻️
information_source ℹ️|info ℹ️|plus ➕|heavy_plus_sign ➕|minus ➖|heavy_minus_sign ➖|new 🆕|ok 🆗|sos 🆘
arrow_up ⬆️|arrow_down ⬇️|arrow_left ⬅️|arrow_right ➡️|arrows_counterclockwise 🔄|repeat 🔁|red_circle 🔴
orange_circle 🟠|yellow_circle 🟡|green_circle 🟢|blue_circle 🔵|purple_circle 🟣|white_circle ⚪|black_circle ⚫
one 1️⃣|two 2️⃣|three 3️⃣|four 4️⃣|five 5️⃣|six 6️⃣|seven 7️⃣|eight 8️⃣|nine 9️⃣|zero 0️⃣|keycap_ten 🔟
`;

const EMOJI = new Map(
  TABLE.trim()
    .split(/[|\n]/)
    .map((entry) => entry.split(" ") as [string, string]),
);

/** The character for an ADF emoji, or undefined when only its name is known. */
export function emojiCharacter(shortName: string, id: string, text: string): string | undefined {
  if (text && !/^:.*:$/.test(text)) return text;
  // Atlassian's id for a standard emoji is its code points, as in 1f468-1f4bb.
  if (/^[0-9a-f]{4,6}(-[0-9a-f]{4,6})*$/i.test(id)) {
    const points = id.split("-").map((hex) => parseInt(hex, 16));
    const valid = (n: number) => n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff);
    if (points.every(valid)) return String.fromCodePoint(...points);
  }
  return EMOJI.get(shortName.replace(/^:|:$/g, ""));
}
