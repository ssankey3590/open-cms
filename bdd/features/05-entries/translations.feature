Feature: Translating an entry
  In a project with several languages, the fields a content type marks as translatable can be
  filled in for each language. An entry's own fields are in the default language; a
  translation holds only the translatable fields filled in for its language. A translation is
  part of the entry: saving it is an edit, with the same version check, history and review
  rules. Readers in a language see each untranslated field in the fallback language instead.

  Background:
    Given a project "Shop" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Carl Contributor | contributor |
      | Eddie Editor     | editor      |
    And the project's languages are set to:
      | code  | name            | fallback |
      | en-us | English         |          |
      | fr-fr | French          |          |
      | fr-ca | Canadian French | fr-fr    |
    And the project has a content type "Product" with fields:
      | uid     | name    | type      | required | localized | options           |
      | title   | Title   | text      | yes      | yes       |                   |
      | summary | Summary | multiline |          | yes       |                   |
      | link    | Link    | text      |          | yes       | {"format": "url"} |
      | price   | Price   | number    |          |           |                   |
    And "Cora Contributor" has created a "Product" entry with:
      """
      { "title": "Mug", "summary": "A mug", "price": 5 }
      """

  Scenario: A translation keeps only the translatable fields filled in
    When "Cora Contributor" saves the "fr-fr" translation of the entry "Mug" with:
      """
      { "title": "Tasse", "summary": "", "price": 99 }
      """
    Then the request succeeds
    And the response contains:
      """
      { "version": 2, "fields": { "title": "Mug", "summary": "A mug", "price": 5 }, "defaultLocale": "en-us" }
      """
    And the entry "Mug" has the "fr-fr" translation:
      """
      { "title": "Tasse" }
      """

  Scenario: Translated values are checked like a draft's
    When "Cora Contributor" saves the "fr-fr" translation of the entry "Mug" with:
      """
      { "title": "Tasse", "link": "not a link" }
      """
    Then the entry is refused with these field errors:
      | field | error                     |
      | link  | Enter a valid http(s) URL |

  Scenario: A translation saved on an outdated version is refused
    Given the entry "Mug" has been translated to "fr-fr":
      """
      { "title": "Tasse" }
      """
    When "Cora Contributor" saves the "fr-fr" translation of version 1 of the entry "Mug" with:
      """
      { "title": "Bol" }
      """
    Then the request is refused with status 409 and code "stale_version"
    And the entry "Mug" has the "fr-fr" translation:
      """
      { "title": "Tasse" }
      """

  Scenario: The default language isn't a translation
    When "Cora Contributor" saves the "en-us" translation of the entry "Mug" with:
      """
      { "title": "Cup" }
      """
    Then the request is refused with status 400
    And the error message contains "The default locale’s values are the entry’s own fields"

  Scenario: Only the project's languages can be translated into
    When "Cora Contributor" saves the "de-de" translation of the entry "Mug" with:
      """
      { "title": "Becher" }
      """
    Then the request is refused with status 400 and code "unknown_locale"

  Scenario: A content type without translatable fields has nothing to translate
    Given the project has a content type "Maker" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Cora Contributor" has created a "Maker" entry titled "Acme"
    When "Cora Contributor" saves the "fr-fr" translation of the entry "Acme" with:
      """
      { "title": "Acmé" }
      """
    Then the request is refused with status 400
    And the error message contains "no translatable fields"

  Scenario: Only people who may edit the entry may translate it
    When "Carl Contributor" saves the "fr-fr" translation of the entry "Mug" with:
      """
      { "title": "Tasse" }
      """
    Then the request is refused with status 403
    When "Eddie Editor" saves the "fr-fr" translation of the entry "Mug" with:
      """
      { "title": "Tasse" }
      """
    Then the request succeeds

  Scenario: Translating is recorded in history without demoting an approved entry
    Given the entry "Mug" has been approved
    When "Eddie Editor" saves the "fr-fr" translation of the entry "Mug" with:
      """
      { "title": "Tasse" }
      """
    Then the request succeeds
    And the entry "Mug" has the stage "approved"
    And the history of the entry "Mug" is:
      | version | change        | stage     | by               |
      | 4       | saved         | Approved  | Eddie Editor     |
      | 3       | stage changed | Approved  | Olive Owner      |
      | 2       | stage changed | In review | Olive Owner      |
      | 1       | created       | Draft     | Cora Contributor |

  Scenario: Entry list and detail report per-locale translation status
    Given the entry "Mug" has been translated to "fr-fr":
      """
      { "title": "Tasse", "summary": "Une tasse" }
      """
    When "Olive Owner" sends GET "/api/projects/{project}/entries"
    Then the request succeeds
    And the response contains:
      """
      { "items": [{ "title": "Mug", "translationStatus": [
        { "locale": "fr-fr", "status": "partial", "filled": 2, "total": 3, "publishedIn": [] },
        { "locale": "fr-ca", "status": "missing", "filled": 0, "total": 3, "publishedIn": [] }
      ] }] }
      """

  Scenario: Removing a translation
    Given the entry "Mug" has been translated to "fr-fr":
      """
      { "title": "Tasse" }
      """
    When "Cora Contributor" removes the "fr-fr" translation of the entry "Mug"
    Then the request succeeds
    And the response's "version" is "3"
    And the entry "Mug" has no "fr-fr" translation

  Scenario: Emptying every translated field removes the translation
    Given the entry "Mug" has been translated to "fr-fr":
      """
      { "title": "Tasse" }
      """
    When "Cora Contributor" saves the "fr-fr" translation of the entry "Mug" with:
      """
      { "title": "" }
      """
    Then the request succeeds
    And the entry "Mug" has no "fr-fr" translation

  Scenario: Readers see each untranslated field in the fallback language
    Given the entry "Mug" has been translated to "fr-fr":
      """
      { "title": "Tasse", "summary": "Une tasse" }
      """
    And the entry "Mug" has been translated to "fr-ca":
      """
      { "title": "Tasse à café" }
      """
    And the entry "Mug" has been published to "production"
    And a delivery token for the "production" environment
    When the website requests "/content-types/product/entries/{entry:Mug}?locale=fr-ca"
    Then the request succeeds
    And the response contains:
      """
      { "entry": { "locale": "fr-ca", "fields": { "title": "Tasse à café", "summary": "Une tasse", "price": 5 } } }
      """
    When the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response contains:
      """
      { "entry": { "fields": { "title": "Mug", "summary": "A mug", "price": 5 } } }
      """
