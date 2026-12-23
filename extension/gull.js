/* 小契, the gull: it flies off with what you save and brings it back when it matters.
 *
 * One drawing with a few moods, as inline SVG. Inline because the card lives in other people's
 * pages: a picture file would have to be web-accessible, and any site could then probe for it
 * to tell that the extension is installed. Colours are fixed, so it looks the same on any page. */
self.ChekhovsGunGull = (() => {
  "use strict";
  const INK = "#12283b", WHITE = "#fff", SHADE = "#dfeaf1", WING = "#a9c0d0", BEAK = "#ff9d1c", RIBBON = "#f0523a";
  const line = `stroke="${INK}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"`;

  const EYES = {
    open: `<ellipse cx="79" cy="40" rx="4.6" ry="5.6" fill="${INK}"/><circle cx="80.8" cy="37.6" r="1.7" fill="${WHITE}"/>`,
    happy: `<path d="M73 42q6-8 12 0" fill="none" ${line}/>`,
    asleep: `<path d="M73 39q6 6 12 0" fill="none" ${line}/>`,
  };
  const BEAKS = {
    shut: `<path d="M91 38c10-1 18 3 21 9-7 3-15 4-22 2z" fill="${BEAK}" ${line}/>`,
    open: `<path d="M91 36c10-3 19 0 22 6-8 3-15 4-22 3z" fill="${BEAK}" ${line}/><path d="M91 46c6 2 12 3 16 3-3 6-10 8-17 5z" fill="${BEAK}" ${line}/>`,
  };
  const LEGS = `<g fill="none" stroke="${BEAK}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M52 98v13M46 113l6-3 8 3"/><path d="M68 98v13M62 113l6-3 8 3"/></g>`;
  const SITTING = `<ellipse cx="60" cy="107" rx="34" ry="5" fill="${INK}" opacity=".1"/>`;
  const BODY = `<path d="M80 18c14 0 23 11 22 25-1 8-3 13-3 21 0 22-16 38-39 38C36 102 17 88 6 66c13 5 24 3 33-5 10-9 12-19 17-28 5-10 13-15 24-15z" fill="${WHITE}" ${line}/>
    <path d="M97 64c0 20-15 34-37 34-14 0-27-6-37-16 12 6 26 8 39 5 17-4 29-13 35-23z" fill="${SHADE}"/>`;
  const CHEEK = `<ellipse cx="84" cy="52" rx="5" ry="3.2" fill="#ffc2a8"/>`;
  const FOLDED = `<path d="M70 62c2 16-10 27-28 27-13 0-24-5-33-15 10 1 19-1 27-6 9-6 19-12 34-6z" fill="${WING}" ${line}/><path d="M9 74c5 6 11 10 18 13l3-9c-7 0-14-1-21-4z" fill="${INK}"/>`;
  const RAISED = `<g class="wing"><path d="M62 72C45 74 28 62 19 34c12 7 20 9 28 9 13 0 23 9 21 22-1 4-3 6-6 7z" fill="${WING}" ${line}/><path d="M19 34c2 7 5 13 8 18l7-10c-5-2-10-4-15-8z" fill="${INK}"/></g>`;
  const CARRIED = `<g class="ribbon"><path d="M101 47h15v31l-7.5-6-7.5 6z" fill="${RIBBON}" ${line}/></g>`;
  const Z = `<g class="z" fill="none" stroke="#5d7f97" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M100 20h9l-9 10h9"/><path d="M113 4h6l-6 7h6"/></g>`;
  const SPARKS = `<g class="sparks" fill="${BEAK}"><path d="M108 14l2.4 5.6 5.6 2.4-5.6 2.4-2.4 5.6-2.4-5.6-5.6-2.4 5.6-2.4z"/><path d="M36 12l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z"/></g>`;

  const MOODS = {
    carry: [LEGS, BODY, CHEEK, FOLDED, EYES.open, CARRIED, BEAKS.shut],   // bringing something back
    hello: [LEGS, BODY, CHEEK, EYES.open, BEAKS.open, RAISED],            // greeting
    fly: [BODY, CHEEK, EYES.open, CARRIED, BEAKS.shut, RAISED],           // off with a save, on its way
    calm: [LEGS, BODY, CHEEK, FOLDED, EYES.open, BEAKS.shut],             // listening
    asleep: [SITTING, `<g transform="translate(0 6)">`, BODY, CHEEK, FOLDED, EYES.asleep, BEAKS.shut, "</g>", Z], // too few saves yet
    happy: [LEGS, BODY, CHEEK, EYES.happy, BEAKS.open, RAISED, SPARKS],   // something got learned
  };

  /** The gull as an SVG string. Decorative: the words beside it always say the same thing. */
  return (mood = "calm") =>
    `<svg class="gull gull-${mood}" viewBox="0 0 122 118" aria-hidden="true" focusable="false">${(MOODS[mood] || MOODS.calm).join("")}</svg>`;
})();
