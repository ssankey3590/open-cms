# Translating an entry

If your project has more than one language, entries can be translated.

1. Open the entry and choose a language in the **Language** list at the top.
2. The form now shows only the **translatable** fields. Fill them in for that language; they save
   automatically, like the main form.
3. Switch back to the default language to edit everything else.

Things to know:

- Which fields are translatable is set in the content type (see
  [Field settings](../05-content-model/02-fields/04-field-settings.md)). Other fields are the same in
  every language, and the translation lists them so you know.
- An empty translated field isn't a problem: readers in that language see the fallback language's
  value instead, and the form tells you which value that is.
- A translation is part of the entry and shares its history and versions, but editing a translation
  keeps the default language's review stage intact (an approved entry stays approved).
- In a multi-language project, the entries list shows a compact translation status badge per
  language (complete, partial or missing, with how many translatable fields are filled and where
  each language is live).
- The status next to the entry's title is the translation's while you edit one, with **Try again**
  if the connection failed. Publishing, moving the entry to another stage and exporting save your
  latest translation edits first, and the browser asks before you leave with some unsaved.
- If someone else saves the entry while you translate, your translation edits stop saving: select
  **Load their version** to carry on in the same language from theirs.

The project's languages are set under **Settings** (see
[Languages](../07-administration/05-languages.md)).
