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
- A translation is part of the entry: it shares its history, review stage and publishing. Editing a
  translation of an approved entry returns it to draft, just like editing the main fields.

The project's languages are set under **Settings** (see
[Languages](../07-administration/05-languages.md)).
