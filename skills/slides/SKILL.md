---
name: slides
description: Make a slide presentation as one self-contained HTML file that opens in any browser, with keyboard navigation and print to PDF.
---

# Slides

The user asks for a presentation. Deliver one HTML file (default `slides.html`) built from the template in this skill's folder. The template already has the layout, navigation, slide numbers and print styles; you only write the slides.

## Steps

1. Read the sources the user points to. Use only what they say; do not add claims, praise or labels they do not support.
2. Plan the deck: a title slide, one idea per slide, a closing slide. Usually 6 to 12 slides, in the user's language.
3. Copy the template: `cp "<this skill's folder>/template.html" slides.html`
4. With one edit on slides.html, replace the line `<!-- SLIDES -->` with your `<section>` elements. In the same edit call, change `<html lang="en">` to the user's language (for example `pt-BR`).
5. Do not change anything else in the file.

## Slide markup

Each slide is one `<section>` directly inside the frame. At most 5 short bullets per slide. Speaker notes go in `<aside class="notes">` (hidden on screen).

```html
<section class="title">
  <h1>Presentation title</h1>
  <p class="subtitle">One line about it</p>
</section>

<section>
  <h2>Slide title</h2>
  <ul>
    <li>Short point with <code>inline code</code></li>
  </ul>
  <aside class="notes">What to say on this slide.</aside>
</section>

<section>
  <h2>Code</h2>
  <pre><code>def soma(a, b):
    return a + b</code></pre>
</section>

<section>
  <h2>Two sides</h2>
  <div class="cols"><div><p>Left</p></div><div><p>Right</p></div></div>
</section>

<section>
  <blockquote>A short quote or key message.</blockquote>
</section>
```

Escape `<`, `>` and `&` inside code as `&lt;`, `&gt;` and `&amp;`. To change the accent color, edit `--accent` in the template's `:root` only if the user asks.
