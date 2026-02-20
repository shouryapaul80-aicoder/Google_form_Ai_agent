// Parse Google Form HTML into a normalized JSON structure.
// We avoid heavy dependencies and rely on practical regex + heuristics.

const SUBJECTIVE_REGEX = /\b(why|motivat|describe|tell us|explain|one line|why do you)\b/i;

function stripTags(input = '') {
  return input.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function decodeHtmlEntities(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function findFormAction(html) {
  const actionMatch = html.match(/<form[^>]*action="([^"]*\/formResponse[^"]*)"/i);
  if (!actionMatch) return null;
  return decodeHtmlEntities(actionMatch[1]);
}

function inferLabelFromContext(html, index, fallback = '') {
  const start = Math.max(0, index - 900);
  const snippet = html.slice(start, index);

  const aria = snippet.match(/aria-label="([^"]+)"[^>]*$/i);
  if (aria?.[1]) return decodeHtmlEntities(aria[1]).trim();

  const labelTag = [...snippet.matchAll(/<label[^>]*>([\s\S]*?)<\/label>/gi)].pop();
  if (labelTag?.[1]) return decodeHtmlEntities(stripTags(labelTag[1]));

  const titleLike = [...snippet.matchAll(/(?:freebirdFormviewerComponentsQuestionBaseTitle|exportItemTitle)[^>]*>([\s\S]*?)<\//gi)].pop();
  if (titleLike?.[1]) return decodeHtmlEntities(stripTags(titleLike[1]));

  return fallback;
}

function parseSelectOptions(selectHtml) {
  return [...selectHtml.matchAll(/<option[^>]*value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/gi)]
    .map((m) => decodeHtmlEntities(stripTags(m[2] || m[1] || '')).trim())
    .filter(Boolean);
}

function parseGoogleFormHtml(html = '') {
  const endpoint = findFormAction(html);
  const fieldsMap = new Map();

  const elementRegex = /<(input|textarea|select)([\s\S]*?)(?:>([\s\S]*?)<\/select>|\/>|><\/textarea>|>)/gi;
  let match;

  while ((match = elementRegex.exec(html)) !== null) {
    const tag = (match[1] || '').toLowerCase();
    const attrs = match[2] || '';
    const selectBody = match[3] || '';

    const name = attrs.match(/\sname="([^"]+)"/i)?.[1] || '';
    if (!name.startsWith('entry.')) continue;

    const required = /\srequired(?:\s|>|=)/i.test(attrs) || /aria-required="true"/i.test(attrs);
    const typeAttr = attrs.match(/\stype="([^"]+)"/i)?.[1]?.toLowerCase();

    const existing = fieldsMap.get(name) || {
      fieldName: name,
      label: '',
      type: 'text',
      options: [],
      required: false,
      isSubjective: false
    };

    const label =
      attrs.match(/aria-label="([^"]+)"/i)?.[1] ||
      inferLabelFromContext(html, match.index, existing.label) ||
      existing.label ||
      name;

    let type = existing.type;
    const options = [...existing.options];

    if (tag === 'textarea') type = 'textarea';
    else if (tag === 'select') {
      type = 'select';
      options.push(...parseSelectOptions(selectBody));
    } else if (tag === 'input') {
      if (['radio', 'checkbox', 'email', 'number', 'date', 'url', 'tel'].includes(typeAttr)) {
        type = typeAttr;
      } else {
        type = 'text';
      }

      if (['radio', 'checkbox'].includes(type)) {
        const value = attrs.match(/\svalue="([^"]*)"/i)?.[1] || '';
        const cleanValue = decodeHtmlEntities(value).trim();
        if (cleanValue) options.push(cleanValue);
      }
    }

    const dedupedOptions = [...new Set(options.map((o) => o.trim()).filter(Boolean))];

    fieldsMap.set(name, {
      fieldName: name,
      label: decodeHtmlEntities(label).trim(),
      type,
      options: dedupedOptions,
      required: existing.required || required,
      isSubjective: SUBJECTIVE_REGEX.test(label)
    });
  }

  return {
    endpoint,
    fields: [...fieldsMap.values()]
  };
}

module.exports = { parseGoogleFormHtml, SUBJECTIVE_REGEX };
