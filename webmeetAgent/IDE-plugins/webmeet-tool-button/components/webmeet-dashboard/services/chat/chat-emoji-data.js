// Curated, dependency-free emoji set for the chat picker and `:shortcode:` search.
// Each row is [emoji, shortcode, ...aliases]. Shortcodes use [a-z0-9_+-] only and
// are unique across names and aliases (enforced by tests).

const RAW_CATEGORIES = [
    ['smileys', 'Smileys', '😀', [
        ['😀', 'grinning', 'grin_face'], ['😃', 'smiley'], ['😄', 'smile', 'happy'], ['😁', 'beaming', 'grin'],
        ['😆', 'laughing', 'satisfied'], ['😅', 'sweat_smile'], ['🤣', 'rofl', 'rolling_on_the_floor_laughing'],
        ['😂', 'joy', 'lol'], ['🙂', 'slight_smile', 'slightly_smiling_face'], ['🙃', 'upside_down'],
        ['😉', 'wink'], ['😊', 'blush'], ['😇', 'innocent', 'angel'], ['🥰', 'smiling_hearts', 'in_love'],
        ['😍', 'heart_eyes'], ['🤩', 'star_struck'], ['😘', 'kissing_heart', 'kiss'], ['😋', 'yum'],
        ['😛', 'tongue', 'stuck_out_tongue'], ['😜', 'wink_tongue', 'stuck_out_tongue_winking_eye'],
        ['🤪', 'zany', 'crazy_face'], ['🤗', 'hugs', 'hugging'], ['🤭', 'giggle', 'hand_over_mouth'],
        ['🤫', 'shush', 'shushing'], ['🤔', 'thinking', 'hmm'], ['🤐', 'zipper_mouth'], ['🤨', 'raised_eyebrow'],
        ['😐', 'neutral', 'neutral_face'], ['😑', 'expressionless'], ['😶', 'no_mouth'], ['😏', 'smirk'],
        ['😒', 'unamused'], ['🙄', 'roll_eyes', 'eyeroll'], ['😬', 'grimacing', 'grimace'], ['😌', 'relieved'],
        ['😔', 'pensive'], ['😪', 'sleepy'], ['😴', 'sleeping', 'zzz'], ['😷', 'mask', 'sick'],
        ['🤒', 'thermometer_face', 'fever'], ['🤕', 'head_bandage', 'hurt'], ['🤢', 'nauseated', 'sick_face'],
        ['🤮', 'vomiting', 'puke'], ['🤧', 'sneezing'], ['🥵', 'hot_face'], ['🥶', 'cold_face'],
        ['🥴', 'woozy'], ['😵', 'dizzy_face'], ['🤯', 'exploding_head', 'mind_blown'], ['🤠', 'cowboy'],
        ['🥳', 'partying', 'party_face'], ['😎', 'sunglasses', 'cool'], ['🤓', 'nerd'], ['🧐', 'monocle'],
        ['😕', 'confused'], ['😟', 'worried'], ['🙁', 'slight_frown'], ['☹️', 'frowning'], ['😮', 'open_mouth', 'wow'],
        ['😯', 'hushed'], ['😲', 'astonished'], ['😳', 'flushed'], ['🥺', 'pleading', 'please'],
        ['😦', 'frowning_open'], ['😧', 'anguished'], ['😨', 'fearful', 'scared'], ['😰', 'cold_sweat', 'anxious'],
        ['😥', 'sad_relieved', 'disappointed_relieved'], ['😢', 'cry', 'sad'], ['😭', 'sob'], ['😱', 'scream'],
        ['😖', 'confounded'], ['😣', 'persevere'], ['😞', 'disappointed'], ['😓', 'sweat'], ['😩', 'weary'],
        ['😫', 'tired'], ['🥱', 'yawn'], ['😤', 'triumph', 'huffing'], ['😡', 'rage', 'angry'], ['😠', 'mad'],
        ['🤬', 'cursing', 'swearing'], ['😈', 'smiling_imp', 'devil'], ['💀', 'skull'], ['💩', 'poop', 'shit'],
        ['🤡', 'clown'], ['👻', 'ghost'], ['👽', 'alien'], ['🤖', 'robot'], ['😺', 'smiley_cat'],
        ['❤️', 'heart', 'red_heart'], ['🧡', 'orange_heart'], ['💛', 'yellow_heart'], ['💚', 'green_heart'],
        ['💙', 'blue_heart'], ['💜', 'purple_heart'], ['🖤', 'black_heart'], ['🤍', 'white_heart'],
        ['💔', 'broken_heart'], ['💕', 'two_hearts'], ['💖', 'sparkling_heart'], ['💯', '100', 'hundred']
    ]],
    ['people', 'People and gestures', '👋', [
        ['👍', 'thumbsup', '+1', 'thumbs_up', 'like'], ['👎', 'thumbsdown', '-1', 'thumbs_down', 'dislike'],
        ['👋', 'wave', 'hello'], ['🤚', 'raised_back_of_hand'], ['✋', 'raised_hand', 'hand', 'high_five'],
        ['🖖', 'vulcan', 'spock'], ['👌', 'ok_hand', 'ok'], ['🤌', 'pinched_fingers'], ['🤏', 'pinching_hand'],
        ['✌️', 'victory', 'peace'], ['🤞', 'crossed_fingers', 'fingers_crossed'], ['🤟', 'love_you_gesture'],
        ['🤘', 'metal', 'rock_on'], ['🤙', 'call_me', 'shaka'], ['👈', 'point_left'], ['👉', 'point_right'],
        ['👆', 'point_up_2'], ['👇', 'point_down'], ['☝️', 'point_up'], ['👏', 'clap', 'applause'],
        ['🙌', 'raised_hands', 'hooray'], ['👐', 'open_hands'], ['🤲', 'palms_up'], ['🤝', 'handshake', 'deal'],
        ['🙏', 'pray', 'thanks', 'folded_hands'], ['✍️', 'writing_hand'], ['💅', 'nail_polish'],
        ['🤳', 'selfie'], ['💪', 'muscle', 'strong', 'flexed_biceps'], ['🦾', 'mechanical_arm'],
        ['🧠', 'brain'], ['👀', 'eyes', 'look'], ['👁️', 'eye'], ['👅', 'tongue_out'], ['👄', 'lips', 'mouth'],
        ['👶', 'baby'], ['🧒', 'child'], ['👦', 'boy'], ['👧', 'girl'], ['🧑', 'person'], ['👨', 'man'],
        ['👩', 'woman'], ['🧓', 'older_person'], ['👮', 'police'], ['🕵️', 'detective'], ['💂', 'guard'],
        ['👷', 'construction_worker'], ['🤴', 'prince'], ['👸', 'princess'], ['🧙', 'mage', 'wizard'],
        ['🧚', 'fairy'], ['🧛', 'vampire'], ['🧜', 'merperson'], ['🧝', 'elf'], ['🦸', 'superhero'],
        ['🦹', 'supervillain'], ['🥷', 'ninja'], ['🤦', 'facepalm'], ['🤷', 'shrug'], ['🙋', 'raising_hand'],
        ['🙇', 'bow'], ['💁', 'info_desk_person'], ['🙅', 'no_good'], ['🙆', 'ok_person'], ['💃', 'dancer'],
        ['🕺', 'man_dancing'], ['🚶', 'walking'], ['🏃', 'running', 'runner'], ['🧘', 'lotus_position', 'meditate'],
        ['👨‍💻', 'man_technologist', 'developer'], ['👩‍💻', 'woman_technologist'], ['🫶', 'heart_hands'],
        ['🫡', 'salute'], ['🫠', 'melting_face'], ['🫣', 'peeking_eye'], ['👣', 'footprints']
    ]],
    ['nature', 'Animals and nature', '🐶', [
        ['🐶', 'dog', 'puppy'], ['🐱', 'cat', 'kitten'], ['🐭', 'mouse'], ['🐹', 'hamster'], ['🐰', 'rabbit', 'bunny'],
        ['🦊', 'fox'], ['🐻', 'bear'], ['🐼', 'panda'], ['🐨', 'koala'], ['🐯', 'tiger'], ['🦁', 'lion'],
        ['🐮', 'cow'], ['🐷', 'pig'], ['🐸', 'frog'], ['🐵', 'monkey_face'], ['🙈', 'see_no_evil'],
        ['🙉', 'hear_no_evil'], ['🙊', 'speak_no_evil'], ['🐔', 'chicken'], ['🐧', 'penguin'], ['🐦', 'bird'],
        ['🦆', 'duck'], ['🦅', 'eagle'], ['🦉', 'owl'], ['🦇', 'bat'], ['🐺', 'wolf'], ['🐗', 'boar'],
        ['🐴', 'horse'], ['🦄', 'unicorn'], ['🐝', 'bee', 'honeybee'], ['🐛', 'bug', 'caterpillar'],
        ['🦋', 'butterfly'], ['🐌', 'snail'], ['🐞', 'ladybug', 'beetle'], ['🐜', 'ant'], ['🕷️', 'spider'],
        ['🐢', 'turtle'], ['🐍', 'snake'], ['🦎', 'lizard'], ['🦖', 't_rex', 'dinosaur'], ['🐙', 'octopus'],
        ['🦑', 'squid'], ['🦀', 'crab'], ['🐠', 'tropical_fish'], ['🐟', 'fish'], ['🐬', 'dolphin'],
        ['🐳', 'whale'], ['🦈', 'shark'], ['🐊', 'crocodile'], ['🐘', 'elephant'], ['🦒', 'giraffe'],
        ['🐪', 'camel'], ['🐑', 'sheep'], ['🐐', 'goat'], ['🦔', 'hedgehog'], ['🦥', 'sloth'],
        ['🌵', 'cactus'], ['🎄', 'christmas_tree'], ['🌲', 'evergreen_tree'], ['🌳', 'tree', 'deciduous_tree'],
        ['🌴', 'palm_tree'], ['🌱', 'seedling', 'sprout'], ['🌿', 'herb'], ['☘️', 'shamrock'], ['🍀', 'four_leaf_clover', 'clover'],
        ['🍁', 'maple_leaf'], ['🍂', 'fallen_leaf'], ['🍄', 'mushroom'], ['🌹', 'rose'], ['🌷', 'tulip'],
        ['🌸', 'cherry_blossom'], ['🌻', 'sunflower'], ['🌞', 'sun_face'], ['🌙', 'crescent_moon', 'moon'],
        ['⭐', 'star'], ['🌟', 'glowing_star', 'star2'], ['✨', 'sparkles'], ['⚡', 'zap', 'lightning'],
        ['☀️', 'sunny', 'sun'], ['⛅', 'partly_sunny'], ['☁️', 'cloud'], ['🌧️', 'rain', 'rain_cloud'],
        ['❄️', 'snowflake'], ['⛄', 'snowman'], ['🌈', 'rainbow'], ['🌊', 'ocean', 'wave_water'],
        ['💧', 'droplet'], ['🌍', 'earth', 'globe'], ['🌋', 'volcano'], ['🔥', 'fire', 'flame', 'lit']
    ]],
    ['food', 'Food and drink', '🍔', [
        ['🍏', 'green_apple'], ['🍎', 'apple', 'red_apple'], ['🍐', 'pear'], ['🍊', 'orange', 'tangerine'],
        ['🍋', 'lemon'], ['🍌', 'banana'], ['🍉', 'watermelon'], ['🍇', 'grapes'], ['🍓', 'strawberry'],
        ['🫐', 'blueberries'], ['🍒', 'cherries'], ['🍑', 'peach'], ['🥭', 'mango'], ['🍍', 'pineapple'],
        ['🥥', 'coconut'], ['🥝', 'kiwi'], ['🍅', 'tomato'], ['🍆', 'eggplant'], ['🥑', 'avocado'],
        ['🥦', 'broccoli'], ['🥕', 'carrot'], ['🌽', 'corn'], ['🌶️', 'hot_pepper', 'chili'], ['🥔', 'potato'],
        ['🧄', 'garlic'], ['🧅', 'onion'], ['🍞', 'bread'], ['🥐', 'croissant'], ['🥖', 'baguette'],
        ['🥨', 'pretzel'], ['🧀', 'cheese'], ['🥚', 'egg'], ['🍳', 'fried_egg', 'cooking'], ['🥞', 'pancakes'],
        ['🥓', 'bacon'], ['🥩', 'steak', 'cut_of_meat'], ['🍗', 'poultry_leg', 'chicken_leg'], ['🍖', 'meat_on_bone'],
        ['🌭', 'hotdog'], ['🍔', 'hamburger', 'burger'], ['🍟', 'fries'], ['🍕', 'pizza'], ['🥪', 'sandwich'],
        ['🌮', 'taco'], ['🌯', 'burrito'], ['🥗', 'salad'], ['🍝', 'spaghetti', 'pasta'], ['🍜', 'ramen', 'noodles'],
        ['🍲', 'stew', 'pot_of_food'], ['🍛', 'curry'], ['🍣', 'sushi'], ['🍤', 'shrimp', 'fried_shrimp'],
        ['🍙', 'rice_ball'], ['🍚', 'rice'], ['🥟', 'dumpling'], ['🍦', 'ice_cream', 'soft_serve'],
        ['🍧', 'shaved_ice'], ['🍩', 'doughnut', 'donut'], ['🍪', 'cookie'], ['🎂', 'birthday', 'cake'],
        ['🍰', 'shortcake', 'cake_slice'], ['🧁', 'cupcake'], ['🥧', 'pie'], ['🍫', 'chocolate'],
        ['🍬', 'candy'], ['🍭', 'lollipop'], ['🍯', 'honey'], ['🥛', 'milk'], ['🍼', 'baby_bottle'],
        ['☕', 'coffee'], ['🍵', 'tea'], ['🧃', 'juice_box'], ['🥤', 'cup_with_straw', 'soda'],
        ['🍺', 'beer'], ['🍻', 'beers', 'cheers'], ['🥂', 'clinking_glasses', 'champagne'], ['🍷', 'wine', 'wine_glass'],
        ['🥃', 'whiskey', 'tumbler_glass'], ['🍸', 'cocktail'], ['🍹', 'tropical_drink'], ['🍾', 'bottle_with_popping_cork'],
        ['🥄', 'spoon'], ['🍴', 'fork_and_knife'], ['🍽️', 'plate']
    ]],
    ['activities', 'Activities', '⚽', [
        ['⚽', 'soccer', 'football'], ['🏀', 'basketball'], ['🏈', 'american_football'], ['⚾', 'baseball'],
        ['🎾', 'tennis'], ['🏐', 'volleyball'], ['🏉', 'rugby'], ['🎱', '8ball', 'billiards'], ['🏓', 'ping_pong'],
        ['🏸', 'badminton'], ['🥊', 'boxing_glove'], ['🥋', 'martial_arts'], ['⛳', 'golf'], ['🏹', 'archery'],
        ['🎣', 'fishing'], ['🎽', 'running_shirt'], ['🛹', 'skateboard'], ['⛸️', 'ice_skate'], ['🎿', 'ski'],
        ['🏂', 'snowboarder'], ['🏆', 'trophy'], ['🥇', 'first_place', 'gold_medal'], ['🥈', 'second_place'],
        ['🥉', 'third_place'], ['🏅', 'medal'], ['🎖️', 'military_medal'], ['🎫', 'ticket'], ['🎪', 'circus_tent'],
        ['🎭', 'performing_arts', 'theater'], ['🎨', 'art', 'palette'], ['🎬', 'clapper', 'movie'],
        ['🎤', 'microphone', 'mic', 'karaoke'], ['🎧', 'headphones'], ['🎼', 'musical_score'], ['🎹', 'piano'],
        ['🥁', 'drum'], ['🎷', 'saxophone'], ['🎸', 'guitar'], ['🎻', 'violin'], ['🎲', 'game_die', 'dice'],
        ['♟️', 'chess_pawn', 'chess'], ['🎯', 'dart', 'bullseye', 'direct_hit'], ['🎳', 'bowling'],
        ['🎮', 'video_game', 'gamepad'], ['🧩', 'puzzle_piece', 'puzzle'], ['🎉', 'tada', 'party', 'celebrate'],
        ['🎊', 'confetti_ball'], ['🎈', 'balloon'], ['🎁', 'gift', 'present'], ['🎀', 'ribbon'],
        ['🎃', 'jack_o_lantern', 'halloween'], ['🎆', 'fireworks'], ['🎇', 'sparkler'], ['🧨', 'firecracker'],
        ['🪁', 'kite'], ['🪀', 'yo_yo']
    ]],
    ['travel', 'Travel and places', '✈️', [
        ['🚗', 'car', 'automobile'], ['🚕', 'taxi'], ['🚙', 'suv'], ['🚌', 'bus'], ['🚎', 'trolleybus'],
        ['🏎️', 'racing_car'], ['🚓', 'police_car'], ['🚑', 'ambulance'], ['🚒', 'fire_engine'], ['🚚', 'truck', 'delivery_truck'],
        ['🚜', 'tractor'], ['🛵', 'motor_scooter'], ['🏍️', 'motorcycle'], ['🚲', 'bike', 'bicycle'],
        ['🛴', 'kick_scooter'], ['🚂', 'locomotive', 'steam_train'], ['🚆', 'train'], ['🚇', 'metro', 'subway'],
        ['🚊', 'tram'], ['🚀', 'rocket'], ['🛸', 'ufo', 'flying_saucer'], ['🚁', 'helicopter'], ['✈️', 'airplane', 'plane'],
        ['🛫', 'takeoff'], ['🛬', 'landing'], ['⛵', 'sailboat'], ['🚤', 'speedboat'], ['🚢', 'ship'],
        ['⚓', 'anchor'], ['⛽', 'fuel_pump', 'gas_station'], ['🚦', 'traffic_light'], ['🚧', 'construction'],
        ['🗺️', 'world_map', 'map'], ['🗽', 'statue_of_liberty'], ['🗼', 'tokyo_tower'], ['🏰', 'castle'],
        ['🏯', 'japanese_castle'], ['🏟️', 'stadium'], ['🎡', 'ferris_wheel'], ['🎢', 'roller_coaster'],
        ['⛲', 'fountain'], ['⛺', 'tent', 'camping'], ['🏠', 'house', 'home'], ['🏡', 'house_with_garden'],
        ['🏢', 'office', 'office_building'], ['🏥', 'hospital'], ['🏦', 'bank'], ['🏨', 'hotel'],
        ['🏫', 'school'], ['🏭', 'factory'], ['⛪', 'church'], ['🕌', 'mosque'], ['🌃', 'night_with_stars'],
        ['🌆', 'cityscape'], ['🌅', 'sunrise'], ['🌉', 'bridge_at_night'], ['🏖️', 'beach'], ['🏝️', 'desert_island'],
        ['🏔️', 'mountain_snow'], ['⛰️', 'mountain'], ['🗻', 'mount_fuji'], ['🏕️', 'campsite'], ['🧳', 'luggage'],
        ['⌛', 'hourglass'], ['⏰', 'alarm_clock'], ['🕐', 'one_oclock', 'clock']
    ]],
    ['objects', 'Objects', '💡', [
        ['⌚', 'watch'], ['📱', 'phone', 'mobile', 'iphone'], ['💻', 'laptop', 'computer'], ['🖥️', 'desktop'],
        ['⌨️', 'keyboard'], ['🖱️', 'mouse_computer', 'computer_mouse'], ['💾', 'floppy_disk', 'save'],
        ['💿', 'cd'], ['📷', 'camera'], ['📹', 'video_camera'], ['🎥', 'movie_camera'], ['📺', 'tv'],
        ['📻', 'radio'], ['🔋', 'battery'], ['🔌', 'plug'], ['💡', 'bulb', 'light_bulb', 'idea'],
        ['🔦', 'flashlight'], ['🕯️', 'candle'], ['🧯', 'fire_extinguisher'], ['💸', 'money_with_wings'],
        ['💵', 'dollar', 'money'], ['💰', 'moneybag'], ['💳', 'credit_card'], ['💎', 'gem', 'diamond'],
        ['🔧', 'wrench'], ['🔨', 'hammer'], ['🛠️', 'tools'], ['⚙️', 'gear', 'settings'], ['🔩', 'nut_and_bolt'],
        ['🧰', 'toolbox'], ['🧲', 'magnet'], ['🔬', 'microscope'], ['🔭', 'telescope'], ['📡', 'satellite_antenna'],
        ['💉', 'syringe'], ['💊', 'pill'], ['🩹', 'bandage'], ['🔑', 'key'], ['🗝️', 'old_key'], ['🔒', 'lock', 'locked'],
        ['🔓', 'unlock', 'unlocked'], ['🚪', 'door'], ['🛏️', 'bed'], ['🛋️', 'couch'], ['🚽', 'toilet'],
        ['🚿', 'shower'], ['🛁', 'bathtub'], ['🧴', 'lotion'], ['🧹', 'broom'], ['🧺', 'basket'],
        ['🛒', 'shopping_cart', 'cart'], ['📦', 'package', 'box'], ['📫', 'mailbox'], ['📧', 'email', 'e_mail'],
        ['✉️', 'envelope', 'mail'], ['📝', 'memo', 'note', 'pencil'], ['📁', 'file_folder', 'folder'],
        ['📂', 'open_file_folder'], ['📅', 'calendar', 'date'], ['📆', 'tear_off_calendar'], ['📈', 'chart_up', 'chart_increasing'],
        ['📉', 'chart_down', 'chart_decreasing'], ['📊', 'bar_chart'], ['📋', 'clipboard'], ['📌', 'pushpin', 'pin'],
        ['📎', 'paperclip'], ['📏', 'ruler'], ['✂️', 'scissors'], ['🗑️', 'wastebasket', 'trash'], ['📚', 'books'],
        ['📖', 'book', 'open_book'], ['🔖', 'bookmark'], ['🏷️', 'label', 'tag'], ['📰', 'newspaper'],
        ['🔍', 'mag', 'search'], ['🔎', 'mag_right'], ['🔔', 'bell', 'notification'], ['🔕', 'no_bell', 'mute'],
        ['📢', 'loudspeaker'], ['📣', 'megaphone'], ['💬', 'speech_balloon', 'chat'], ['💭', 'thought_balloon'],
        ['🧪', 'test_tube'], ['🧬', 'dna'], ['🎓', 'mortar_board', 'graduation_cap'], ['👑', 'crown'],
        ['👓', 'glasses'], ['🎒', 'backpack'], ['👟', 'sneaker'], ['🧢', 'cap']
    ]],
    ['symbols', 'Symbols', '✅', [
        ['✅', 'white_check_mark', 'check', 'done'], ['✔️', 'heavy_check_mark', 'tick'], ['☑️', 'ballot_box_check'],
        ['❌', 'x', 'cross_mark'], ['❎', 'negative_cross'], ['⭕', 'o', 'hollow_red_circle'], ['🚫', 'no_entry_sign', 'prohibited'],
        ['⛔', 'no_entry'], ['❗', 'exclamation', 'bang'], ['❓', 'question'], ['❕', 'grey_exclamation'],
        ['❔', 'grey_question'], ['‼️', 'bangbang'], ['⁉️', 'interrobang'], ['⚠️', 'warning'], ['🔴', 'red_circle'],
        ['🟠', 'orange_circle'], ['🟡', 'yellow_circle'], ['🟢', 'green_circle'], ['🔵', 'blue_circle'],
        ['🟣', 'purple_circle'], ['⚫', 'black_circle'], ['⚪', 'white_circle'], ['🟥', 'red_square'],
        ['🟩', 'green_square'], ['🟦', 'blue_square'], ['⬆️', 'arrow_up'], ['⬇️', 'arrow_down'],
        ['⬅️', 'arrow_left'], ['➡️', 'arrow_right'], ['↗️', 'arrow_upper_right'], ['↩️', 'leftwards_arrow_with_hook', 'back_arrow'],
        ['🔄', 'arrows_counterclockwise', 'refresh'], ['🔁', 'repeat'], ['🔀', 'shuffle'], ['▶️', 'play'],
        ['⏸️', 'pause'], ['⏹️', 'stop'], ['⏩', 'fast_forward'], ['⏪', 'rewind'], ['🔼', 'up_button'],
        ['🔽', 'down_button'], ['➕', 'plus', 'heavy_plus_sign'], ['➖', 'minus', 'heavy_minus_sign'],
        ['➗', 'divide'], ['✖️', 'multiply'], ['♾️', 'infinity'], ['💲', 'heavy_dollar_sign'], ['©️', 'copyright'],
        ['®️', 'registered'], ['™️', 'tm', 'trademark'], ['#️⃣', 'hash'], ['*️⃣', 'asterisk_key'], ['0️⃣', 'zero'],
        ['1️⃣', 'one'], ['2️⃣', 'two'], ['3️⃣', 'three'], ['🆗', 'ok_button'], ['🆕', 'new'], ['🆒', 'cool_button'],
        ['🆓', 'free'], ['🆘', 'sos'], ['ℹ️', 'information_source', 'info'], ['🔱', 'trident'],
        ['♻️', 'recycle'], ['⚜️', 'fleur_de_lis'], ['🔰', 'beginner'], ['☮️', 'peace_symbol'], ['☯️', 'yin_yang'],
        ['✝️', 'latin_cross'], ['☢️', 'radioactive'], ['☣️', 'biohazard'], ['💤', 'zzz_sleep', 'sleep_symbol'],
        ['💢', 'anger', 'anger_symbol'], ['💥', 'boom', 'collision'], ['💫', 'dizzy'], ['💦', 'sweat_drops'],
        ['💨', 'dash', 'wind'], ['🏁', 'checkered_flag', 'finish'], ['🚩', 'triangular_flag', 'red_flag'],
        ['🏳️', 'white_flag'], ['🏴', 'black_flag'], ['🔝', 'top'], ['🔜', 'soon'], ['🔙', 'back'], ['🔚', 'end'],
        ['🔅', 'dim'], ['🔆', 'bright'], ['🎵', 'musical_note', 'music'], ['🎶', 'notes'], ['〰️', 'wavy_dash']
    ]]
];

const seen = new Set();
const seenChars = new Set();
/** Rows skipped because a shortcode or emoji was already taken; tests require this to stay empty. */
export const EMOJI_DROPPED_ROWS = [];
export const EMOJI_CATEGORIES = RAW_CATEGORIES.map(([id, label, icon, rows]) => ({
    id,
    label,
    icon,
    emojis: rows.flatMap(([char, name, ...aliases]) => {
        const names = [name, ...aliases];
        if (seenChars.has(char) || names.some((n) => seen.has(n))) {
            EMOJI_DROPPED_ROWS.push(name);
            return [];
        }
        seenChars.add(char);
        names.forEach((n) => seen.add(n));
        return [{ char, name, aliases, category: id }];
    })
}));

export const EMOJI_LIST = EMOJI_CATEGORIES.flatMap((category) => category.emojis);
