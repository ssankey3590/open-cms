Feature: Text formats and patterns
  A single line text field can require a format: an email address, a web address, a slug, or a
  pattern of the content type's own (a regular expression, with an optional message for people
  who get it wrong). Patterns run on the server for every save, so they use RE2, whose matching
  time can't blow up: features it can't run in that time, such as backreferences and lookahead,
  are refused when the schema is saved.

  Background:
    Given a project "Website" with members:
      | name        | role  |
      | Olive Owner | owner |

  Scenario Outline: Values must have the field's format
    Given the project has a content type "Contact" with fields:
      | uid   | name  | type | required | options                    |
      | title | Title | text | yes      |                            |
      | value | Value | text |          | { "format": "<format>" }   |
    When "Olive Owner" saves a new "Contact" entry with:
      """
      { "title": "Bad", "value": "<bad>" }
      """
    Then the entry's values are refused with:
      | field | message   |
      | value | <message> |
    When "Olive Owner" saves a new "Contact" entry with:
      """
      { "title": "Good", "value": "<good>" }
      """
    Then the request succeeds with status 201

    Examples:
      | format | good                         | bad                  | message                                   |
      | email  | ada@example.com              | ada@example          | Enter a valid email address               |
      | url    | https://example.com/a?b=1    | ftp://example.com    | Enter a valid http(s) URL                 |
      | slug   | spring-sale-2026             | Spring Sale          | Use lowercase letters, numbers and hyphens |

  Scenario: An empty optional value doesn't need the format
    Given the project has a content type "Contact" with fields:
      | uid   | name  | type | required | options               |
      | title | Title | text | yes      |                       |
      | email | Email | text |          | { "format": "email" } |
    When "Olive Owner" saves a new "Contact" entry with:
      """
      { "title": "Ada", "email": "" }
      """
    Then the request succeeds with status 201

  Scenario: A pattern must match the whole value
    Given the project has a content type "Product" with fields:
      | uid   | name  | type | required | options                                                                          |
      | title | Title | text | yes      |                                                                                  |
      | code  | Code  | text |          | { "format": "regex", "pattern": "[A-Z]{3}-\\\\d{4}", "patternMessage": "Use a code like ABC-1234" } |
    When "Olive Owner" saves a new "Product" entry with:
      """
      { "title": "Too long", "code": "ABC-12345" }
      """
    Then the entry's values are refused with:
      | field | message                  |
      | code  | Use a code like ABC-1234 |
    When "Olive Owner" saves a new "Product" entry with:
      """
      { "title": "Extra in front", "code": "xABC-1234" }
      """
    Then the entry's values are refused with:
      | field | message                  |
      | code  | Use a code like ABC-1234 |
    When "Olive Owner" saves a new "Product" entry with:
      """
      { "title": "Widget", "code": "ABC-1234" }
      """
    Then the request succeeds with status 201

  Scenario: Without a message of its own, a pattern says the value doesn't match
    Given the project has a content type "Product" with fields:
      | uid   | name  | type | required | options                                 |
      | title | Title | text | yes      |                                         |
      | code  | Code  | text |          | { "format": "regex", "pattern": "\\\\d+" } |
    When "Olive Owner" saves a new "Product" entry with:
      """
      { "title": "Widget", "code": "12a" }
      """
    Then the entry's values are refused with:
      | field | message                             |
      | code  | Doesn't match the required pattern |

  Scenario Outline: Patterns RE2 can't run are refused when the schema is saved
    When "Olive Owner" creates a content type titled "Product" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "code", "displayName": "Code", "type": "text", "options": { "format": "regex", "pattern": "<pattern>" } }
      ]
      """
    Then the schema is refused with the issues:
      | path              | message   |
      | 1.options.pattern | <message> |

    Examples:
      | pattern      | message                                      |
      | (a)\\\\1     | Backreferences (\\1, \\2 …) aren’t supported |
      | a(?=b)       | Lookahead and lookbehind aren’t supported    |
      | a(?<!b)      | Lookahead and lookbehind aren’t supported    |
      | (a           | Not a valid pattern: missing closing ): `(a` |

  Scenario: The regex format needs a pattern, and a pattern needs the regex format
    When "Olive Owner" creates a content type titled "Product" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "code", "displayName": "Code", "type": "text", "options": { "format": "regex" } },
        { "uid": "sku", "displayName": "SKU", "type": "text", "options": { "pattern": "\\d+", "patternMessage": "Digits only" } }
      ]
      """
    Then the schema is refused with the issues:
      | path                     | message                                  |
      | 1.options.pattern        | Enter a pattern                          |
      | 2.options.pattern        | A pattern needs the Regex format         |
      | 2.options.patternMessage | A pattern message needs the Regex format |

  Scenario: Requiring a format or a new pattern is a change to confirm
    Given the project has a content type "Product" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
      | email | Email | text |          |
      | code  | Code  | text |          |
    When "Olive Owner" saves the content type "Product" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "email", "displayName": "Email", "type": "text", "options": { "format": "email" } },
        { "uid": "code", "displayName": "Code", "type": "text", "options": { "format": "regex", "pattern": "[a-z]+" } }
      ]
      """
    Then the save asks to confirm these changes:
      | field | change                            |
      | Email | Now requires the email format     |
      | Code  | Now requires the pattern [a-z]+   |
