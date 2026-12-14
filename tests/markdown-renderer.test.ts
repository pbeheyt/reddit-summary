import { describe, expect, it } from 'vitest';
import { renderMarkdownToFragment } from '@/lib/markdown-renderer';

describe('renderMarkdownToFragment', () => {
  it('rend deux sections distinctes et le formatage inline sans balises dangereuses', () => {
    const md = [
      '### Le post',
      'Texte en **gras** et *italique* avec `code`.',
      '- Point avec [lien sûr](https://example.com)',
      '',
      "### Ce qu'en disent les commentaires",
      '> Citation importante',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    const sections = wrapper.querySelectorAll('section.rs-section');
    expect(sections.length).toBe(2);
    expect(wrapper.querySelector('strong')?.textContent).toBe('gras');
    expect(wrapper.querySelector('em')?.textContent).toBe('italique');
    expect(wrapper.querySelector('code')?.textContent).toBe('code');
    expect(wrapper.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    expect(wrapper.querySelector('blockquote')?.textContent).toBe('Citation importante');
  });

  it('neutralise les balises HTML et les liens javascript:', () => {
    const md = '<script>alert(1)</script> et [xss](javascript:alert(1))';
    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    expect(wrapper.querySelector('script')).toBeNull();
    expect(wrapper.querySelector('a')).toBeNull();
    expect(wrapper.textContent).toContain('<script>alert(1)</script>');
  });

  it('rend les URLs avec parenthèses, les listes numérotées et les blocs de code clôturés', () => {
    const md = [
      '### Détails',
      '1. **[Rust](https://en.wikipedia.org/wiki/Rust_(programming_language))**',
      '```ts',
      '# pas un titre',
      'const x = 1;',
      '```',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    expect(wrapper.querySelector('ol.rs-list li strong a')?.getAttribute('href')).toBe(
      'https://en.wikipedia.org/wiki/Rust_(programming_language)'
    );
    expect(wrapper.querySelector('pre.rs-code-block code')?.textContent).toContain(
      '# pas un titre'
    );
    expect(wrapper.querySelectorAll('section.rs-section')).toHaveLength(1);
  });

  it('préserve l’imbrication des sous-listes et garde #### dans la section courante', () => {
    const md = [
      '### Commentaires',
      '#### Consensus',
      '- Point parent',
      '  - Sous-point 1',
      '  - Sous-point 2',
      '- Deuxième parent',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    const sections = wrapper.querySelectorAll('section.rs-section');
    expect(sections).toHaveLength(1);
    expect(sections[0]?.querySelector('h4.rs-subheading')?.textContent).toBe('Consensus');

    const topItems = sections[0]?.querySelectorAll(':scope > ul.rs-list > li');
    expect(topItems).toHaveLength(2);
    const nestedItems = topItems?.[0]?.querySelectorAll(':scope > ul.rs-sublist > li');
    expect(nestedItems).toHaveLength(2);
    expect(nestedItems?.[0]?.textContent).toBe('Sous-point 1');
  });

  it('ne subit aucun backtracking ReDoS sur un lien non fermé en cours de streaming', () => {
    const partial = `[lien](https://example.com/${'a'.repeat(80)}`;
    const t0 = performance.now();
    const frag = renderMarkdownToFragment(partial, document);
    const elapsed = performance.now() - t0;

    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);
    expect(elapsed).toBeLessThan(100);
    expect(wrapper.textContent).toContain('https://example.com/');
  });

  it('rend le LaTeX inline du cas signalé en MathML sans délimiteurs bruts', () => {
    const md =
      'moins de $1\\text{e}26$ FLOPs et (de $1\\text{e}26$ à $1\\text{e}25$ FLOPs)';
    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    const mathSpans = wrapper.querySelectorAll('span.rs-math');
    expect(mathSpans).toHaveLength(3);
    const mathNodes = wrapper.querySelectorAll('span.rs-math > math');
    expect(mathNodes).toHaveLength(3);
    expect(mathNodes[0]?.namespaceURI).toBe('http://www.w3.org/1998/Math/MathML');
    expect(mathSpans[0]?.textContent).toBe('1e26');
    expect(mathSpans[2]?.textContent).toBe('1e25');
    expect(wrapper.textContent).not.toContain('$');
    expect(wrapper.textContent).not.toContain('\\text');
  });

  it('rend les délimiteurs \\(...\\), \\[...\\] et $$...$$ en mode inline et bloc', () => {
    const md = [
      'Inline \\(E = mc^2\\) et bloc :',
      '',
      '$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$$',
      '',
      '$$',
      'a^2 + b^2 = c^2',
      '$$',
      '',
      '\\[x_1 + x_2 = 0\\]',
      '',
      '\\[',
      'y = mx + b',
      '\\]',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    expect(wrapper.querySelectorAll('span.rs-math')).toHaveLength(1);
    const blocks = wrapper.querySelectorAll('div.rs-math-block');
    expect(blocks).toHaveLength(4);
    for (const block of blocks) {
      const math = block.querySelector('math');
      expect(math).not.toBeNull();
      expect(math?.getAttribute('display')).toBe('block');
    }
  });

  it('gère le LaTeX dans le gras/listes, les multiplications * et le français accentué', () => {
    const md = [
      '- **$1\\text{e}26$** et seuil de $10^{26}$ FLOPs',
      'Produit : $a * b + c * d$ et $\\text{coût} = 10^{26}$.',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    expect(wrapper.querySelector('li strong span.rs-math math')).not.toBeNull();
    expect(wrapper.querySelectorAll('em')).toHaveLength(0);
    expect(wrapper.querySelectorAll('span.rs-math')).toHaveLength(4);
    expect(wrapper.textContent).toContain('coût');
  });

  it('préserve la priorité du code sur les délimiteurs LaTeX', () => {
    const md = [
      'Code inline `$1\\text{e}26$` ici.',
      '```tex',
      '$$x^2 + y^2 = z^2$$',
      '```',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    expect(wrapper.querySelectorAll('math')).toHaveLength(0);
    expect(wrapper.querySelector('code.rs-inline-code')?.textContent).toBe('$1\\text{e}26$');
    expect(wrapper.querySelector('pre.rs-code-block code')?.textContent).toBe(
      '$$x^2 + y^2 = z^2$$'
    );
  });

  it('évite les faux positifs sur les montants en dollars tout en rendant les vraies formules', () => {
    const md = [
      'entre $10 et $20, $10-$20, 50$ à 100$.',
      'coûte $10, et l’autre 20$.',
      'Coût de $10 (environ $x$ par mois).',
      'entre $5 et $10 (soit $1\\text{e}1$).',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    const maths = wrapper.querySelectorAll('span.rs-math');
    expect(maths).toHaveLength(2);
    expect(maths[0]?.textContent).toBe('x');
    expect(maths[1]?.textContent).toBe('1e1');
    expect(wrapper.textContent).toContain('$10 et $20');
    expect(wrapper.textContent).toContain('$10-$20');
    expect(wrapper.textContent).toContain('50$ à 100$');
    expect(wrapper.textContent).toContain('Coût de $10');
    expect(wrapper.textContent).toContain('entre $5 et $10');
  });

  it('se replie proprement sur du LaTeX invalide, un bloc non fermé et neutralise \\href', () => {
    const md = [
      'Invalide : $\\commandeInconnue{x}$.',
      'Sécurité : $\\href{javascript:alert(1)}{click}$.',
      '$$',
      'x + y',
    ].join('\n');

    const frag = renderMarkdownToFragment(md, document);
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);

    expect(wrapper.querySelectorAll('math')).toHaveLength(0);
    expect(wrapper.querySelectorAll('a')).toHaveLength(0);
    expect(wrapper.textContent).toContain('$\\commandeInconnue{x}$');
    expect(wrapper.textContent).toContain('$\\href{javascript:alert(1)}{click}$');
    expect(wrapper.textContent).toContain('x + y');
  });

  it('reste linéaire O(n) sur de nombreux délimiteurs $ et liens non fermés', () => {
    const hostile = `${'$'.repeat(500)} ${'[a](https://example.com/'.repeat(50)}`;
    const t0 = performance.now();
    const frag = renderMarkdownToFragment(hostile, document);
    const elapsed = performance.now() - t0;

    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);
    expect(elapsed).toBeLessThan(100);
    expect(wrapper.textContent).toContain('https://example.com/');
  });
});
