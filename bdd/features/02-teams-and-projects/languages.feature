Feature: A project's languages
  A project's languages are set in its settings, by people who may edit them. Each language
  can fall back to another, such as Canadian French to French; the default language, whose
  values are the entries' own fields, is fixed. Removing a language removes its translations.

  Background:
    Given a project "Shop" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |

  Scenario: A new project has one language, English
    Then the project's languages are:
      | code  | name    | fallback |
      | en-us | English |          |
    And the project's default language is "en-us"

  Scenario: Adding languages, one falling back to another
    When "Olive Owner" sets the project's languages to:
      | code  | name            | fallback |
      | en-us | English         |          |
      | fr-fr | French          |          |
      | fr-ca | Canadian French | fr-fr    |
    Then the request succeeds
    And the project's languages are:
      | code  | name            | fallback |
      | en-us | English         |          |
      | fr-fr | French          |          |
      | fr-ca | Canadian French | fr-fr    |
    And the project's default language is "en-us"

  Scenario: Language codes are kept in lowercase
    When "Olive Owner" sets the project's languages to:
      | code  | name    | fallback |
      | en-us | English |          |
      | DE-de | German  |          |
    Then the request succeeds
    And the project's languages are:
      | code  | name    | fallback |
      | en-us | English |          |
      | de-de | German  |          |

  Scenario: Only people who may edit the project's settings change its languages
    When "Eddie Editor" sets the project's languages to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    Then the request is refused with status 403

  Scenario: The default language can't be removed
    When "Olive Owner" sets the project's languages to:
      | code  | name   | fallback |
      | fr-fr | French |          |
    Then the request is refused with status 400 and code "invalid_locales"
    And the error message contains "The default locale \"en-us\" must be in the list"

  Scenario: The default language can't be changed
    When "Olive Owner" sends PUT "/api/projects/{project}/locales" with:
      """
      { "locales": [{ "code": "en-us", "name": "English" }, { "code": "fr-fr", "name": "French" }], "defaultLocale": "fr-fr" }
      """
    Then the request succeeds
    And the project's default language is "en-us"

  Scenario: The default language falls back to nothing
    When "Olive Owner" sets the project's languages to:
      | code  | name    | fallback |
      | en-us | English | fr-fr    |
      | fr-fr | French  |          |
    Then the request is refused with status 400 and code "invalid_locales"
    And the error message contains "The default locale can't fall back to another"

  Scenario: A language falls back to one in the list
    When "Olive Owner" sets the project's languages to:
      | code  | name    | fallback |
      | en-us | English |          |
      | de-de | German  | nl-nl    |
    Then the request is refused with status 400 and code "invalid_locales"
    And the error message contains "\"de-de\" falls back to \"nl-nl\", which isn't in the list"

  Scenario: Fallbacks can't go round in a loop
    When "Olive Owner" sets the project's languages to:
      | code  | name            | fallback |
      | en-us | English         |          |
      | fr-fr | French          | fr-ca    |
      | fr-ca | Canadian French | fr-fr    |
    Then the request is refused with status 400 and code "invalid_locales"
    And the error message contains "is part of a fallback loop"

  Scenario Outline: Each language needs a code and a name
    When "Olive Owner" sets the project's languages to:
      | code   | name    | fallback |
      | en-us  | English |          |
      | <code> | <name>  |          |
    Then the request is refused with status 400 and code "invalid_locales"
    And the error message contains "<problem>"

    Examples:
      | code   | name    | problem                        |
      | french | French  | \"french\" isn't a locale code |
      | en-us  | English | \"en-us\" is listed twice     |
      | fr-fr  |         | Give \"fr-fr\" a name         |

  Scenario: Removing a language removes its translations
    Given the project has a content type "Product" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And the project's languages are set to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And "Olive Owner" has created a "Product" entry titled "Mug"
    And the entry "Mug" has been translated to "fr-fr":
      """
      { "title": "Tasse" }
      """
    And the entry "Mug" has been published to "production"
    And a delivery token for the "production" environment
    When "Olive Owner" sets the project's languages to:
      | code  | name    | fallback |
      | en-us | English |          |
    Then the request succeeds
    And the entry "Mug" has no translations
    # Added back, French starts without translations, on the website too.
    When "Olive Owner" sets the project's languages to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And the website requests "/content-types/product/entries/{entry:Mug}?locale=fr-fr"
    Then the response contains:
      """
      { "entry": { "fields": { "title": "Mug" } } }
      """
