import test from 'node:test';
import assert from 'node:assert/strict';
import { appendChatText } from '../../IDE-plugins/webmeet-tool-button/components/webmeet-dashboard/services/chat-message-text.js';

class FakeNode {
    constructor(tag, doc) {
        this.tag = tag; this.ownerDocument = doc; this.childNodes = []; this.attrs = {}; this.listeners = {};
        this.className = ''; this.textContent = '';
        const node = this;
        this.classList = {
            contains: (c) => node.className.split(/\s+/).includes(c),
            toggle: (c, force) => {
                const has = node.classList.contains(c);
                const want = force === undefined ? !has : force;
                const rest = node.className.split(/\s+/).filter((x) => x && x !== c);
                node.className = (want ? [...rest, c] : rest).join(' ');
            }
        };
    }
    append(child) { this.childNodes.push(child); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(type, fn) { this.listeners[type] = fn; }
}
const doc = {
    createElement: (tag) => new FakeNode(tag, doc),
    createTextNode: (value) => Object.assign(new FakeNode('#text', doc), { textContent: value })
};

// Compact serialization: <tag.class>children</tag>; text escapes nothing so assertions stay readable.
function dump(node) {
    if (node.tag === '#text') return node.textContent;
    const cls = node.className ? `.${node.className.replace(/\s+/g, '.')}` : '';
    const inner = node.childNodes.length ? node.childNodes.map(dump).join('') : node.textContent;
    return `<${node.tag}${cls}>${inner}</${node.tag}>`;
}
function render(text, known = []) {
    const root = doc.createElement('div');
    appendChatText(root, text, known);
    return root;
}
const html = (text, known) => render(text, known).childNodes.map(dump).join('');
const strong = (s) => `<strong>${s}</strong>`;
const em = (s) => `<em>${s}</em>`;

test('basic inline markdown maps to DOM elements', () => {
    assert.equal(html('a **b** c'), `a ${strong('b')} c`);
    assert.equal(html('a *b* c'), `a ${em('b')} c`);
    assert.equal(html('a _b_ c'), `a ${em('b')} c`);
    assert.equal(html('a ~~b~~ c'), 'a <s>b</s> c');
    assert.equal(html('plain text'), 'plain text');
    assert.equal(html(''), '');
});

test('nesting works for bold, italic and strike', () => {
    assert.equal(html('**a *b* c**'), strong(`a ${em('b')} c`));
    assert.equal(html('***x***'), em(strong('x')));
    assert.equal(html('~~**a**~~'), `<s>${strong('a')}</s>`);
    assert.equal(html('*a ~~b~~*'), em('a <s>b</s>'));
});

test('unmatched or ill-flanked markers stay literal', () => {
    assert.equal(html('**open'), '**open');
    assert.equal(html('a * b * c'), 'a * b * c');
    assert.equal(html('2 ~ 3 ~~ 4'), '2 ~ 3 ~~ 4');
    assert.equal(html('snake_case_name'), 'snake_case_name');
    assert.equal(html('__init__'), '__init__');
    assert.equal(html('****'), '****');
    assert.equal(html('**a *b** c*'), `${strong('a *b')} c*`);
    assert.equal(html('one | two || three'), 'one | two || three');
});

test('backslash escapes a marker', () => {
    assert.equal(html('\\*not italic\\*'), '*not italic*');
    assert.equal(html('\\**x*'), `*${em('x')}`);
    assert.equal(html('\\**x**'), '**x**');
    assert.equal(html('a\\\\b'), 'a\\b');
    assert.equal(html('keep \\n and \\q'), 'keep \\n and \\q');
    assert.equal(html('\\`x\\`'), '`x`');
});

test('inline code parses nothing inside and may use longer fences', () => {
    assert.equal(html('`**a** https://example.com @x`'), '<code.webmeet-chat-code>**a** https://example.com @x</code>');
    assert.equal(html('x `a` y `b`'), 'x <code.webmeet-chat-code>a</code> y <code.webmeet-chat-code>b</code>');
    assert.equal(html('`` a`b ``'), '<code.webmeet-chat-code> a`b </code>');
    assert.equal(html('lonely ` tick'), 'lonely ` tick');
    assert.equal(html('*a `b*` c*'), `${em('a <code.webmeet-chat-code>b*</code> c')}`);
    const links = render('`https://example.com`').childNodes[0];
    assert.equal(links.tag, 'code');
});

test('fenced code blocks parse nothing inside', () => {
    const root = render('before\n```js\n**not bold** https://example.com\n```\nafter');
    assert.equal(root.childNodes.map(dump).join('|'), 'before|<pre.webmeet-chat-code-block><code.language-js>**not bold** https://example.com</code></pre>|after');
    assert.equal(html('```\nplain\nlines\n```'), '<pre.webmeet-chat-code-block><code>plain\nlines</code></pre>');
    assert.equal(html('```evil"onload=x\ncode\n```'), '<pre.webmeet-chat-code-block><code>code</code></pre>');
    assert.equal(html('```\nunterminated'), '```\nunterminated');
    assert.equal(html('```inline``` x'), '<code.webmeet-chat-code>inline</code> x');
});

test('block quotes group consecutive quoted lines', () => {
    const root = render('> one\n> **two**\nplain\n> again');
    assert.deepEqual(root.childNodes.map(dump), [
        `<blockquote.webmeet-chat-quote>one\n${strong('two')}</blockquote>`, 'plain', '<blockquote.webmeet-chat-quote>again</blockquote>'
    ]);
    assert.equal(html('a > b'), 'a > b');
    assert.equal(html('>nospace'), '>nospace');
});

test('spoilers hide until clicked and respond to Enter and Space', () => {
    const root = render('||secret **bold**||');
    const spoiler = root.childNodes[0];
    assert.equal(spoiler.tag, 'span');
    assert.equal(spoiler.className, 'webmeet-chat-spoiler');
    assert.equal(spoiler.tabIndex, 0);
    assert.equal(spoiler.attrs.role, 'button');
    assert.equal(dump(spoiler), `<span.webmeet-chat-spoiler>secret ${strong('bold')}</span>`);
    spoiler.listeners.click({ target: spoiler });
    assert.equal(spoiler.classList.contains('webmeet-chat-spoiler-revealed'), true);
    assert.equal(spoiler.attrs['aria-expanded'], 'true');
    spoiler.listeners.click({ target: spoiler });
    assert.equal(spoiler.classList.contains('webmeet-chat-spoiler-revealed'), false);
    let prevented = 0;
    spoiler.listeners.keydown({ target: spoiler, key: 'Enter', preventDefault() { prevented += 1; } });
    assert.equal(spoiler.classList.contains('webmeet-chat-spoiler-revealed'), true);
    spoiler.listeners.keydown({ target: spoiler, key: ' ', preventDefault() { prevented += 1; } });
    assert.equal(spoiler.classList.contains('webmeet-chat-spoiler-revealed'), false);
    spoiler.listeners.keydown({ target: spoiler, key: 'a', preventDefault() { prevented += 1; } });
    assert.equal(prevented, 2);
    assert.equal(spoiler.classList.contains('webmeet-chat-spoiler-revealed'), false);
    // A click on a link inside a spoiler follows the link and does not toggle it.
    spoiler.listeners.click({ target: { closest: (s) => (s === 'a' ? {} : null) } });
    assert.equal(spoiler.classList.contains('webmeet-chat-spoiler-revealed'), false);
});

test('links and known mentions work inside formatting and not inside code', () => {
    const known = ['@file:a_b.md'];
    const bold = render('**see https://example.com/a_b_c now**', known).childNodes[0];
    assert.equal(bold.tag, 'strong');
    const link = bold.childNodes[1];
    assert.equal(link.tag, 'a');
    assert.equal(link.href, 'https://example.com/a_b_c');
    assert.equal(link.target, '_blank');
    assert.equal(link.rel, 'noopener noreferrer');
    assert.equal(render('**https://example.com**').childNodes[0].childNodes[0].href, 'https://example.com/');
    assert.equal(html('*see @file:a_b.md now*', known), '<em>see <strong.webmeet-chat-mention>@file:a_b.md</strong> now</em>');
    assert.equal(html('`@file:a_b.md`', known), '<code.webmeet-chat-code>@file:a_b.md</code>');
    assert.equal(html('@unknown **x**', known), `@unknown ${strong('x')}`);
});

test('HTML and executable URLs stay uninterpreted text', () => {
    const root = render('<img src=x onerror=alert(1)> **<b>x</b>** javascript:alert(1) [a](javascript:alert(1))');
    const all = [];
    (function walk(n) { all.push(n); n.childNodes.forEach(walk); })(root);
    assert.deepEqual(all.filter((n) => n.tag === 'a' || n.tag === 'img' || n.tag === 'b'), []);
    assert.equal(root.childNodes[0].textContent, '<img src=x onerror=alert(1)> ');
    assert.equal(dump(root.childNodes[1]), strong('<b>x</b>'));
    assert.equal(html('data:text/html,<script>x</script>'), 'data:text/html,<script>x</script>');
});

test('whitespace and newlines are preserved as text', () => {
    assert.equal(html('a\n\n  b   **c**\nd'), `a\n\n  b   ${strong('c')}\nd`);
    assert.equal(render('one\ntwo').childNodes.length, 1);
});

test('pathological 4,000-character inputs render quickly', () => {
    const inputs = [
        '*a '.repeat(1333), '**a '.repeat(1000), '_a '.repeat(1333), '~~a '.repeat(1000), '||a '.repeat(1000),
        '*'.repeat(4000), '`'.repeat(4000), '` '.repeat(2000), '*_~|`'.repeat(800), '*a**b***'.repeat(500),
        '> '.repeat(2000), '```\n'.repeat(1000), '\\*'.repeat(2000), '*a _b ~~c ||d '.repeat(285),
        '*a*'.repeat(1333), 'x '.repeat(2000) + '**'
    ];
    for (const input of inputs) {
        const text = input.slice(0, 4000);
        const started = performance.now();
        render(text);
        const elapsed = performance.now() - started;
        assert.ok(elapsed < 100, `${JSON.stringify(text.slice(0, 12))} took ${elapsed.toFixed(1)} ms`);
    }
});
