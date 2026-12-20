Feature: Duplicating entries, incoming references, and reference-aware publishing
  Editors can duplicate an entry in one click as a new draft, inspect which live entries
  reference an entry ("Where used"), and check or publish unpublished referenced entries
  atomically when publishing.

  Background:
    Given a project "Blog" with members:
      | name  | role       |
      | Alice | owner      |
      | Bob   | subscriber |
    And the project has a content type "Author" with fields:
      | uid   | name | type | required |
      | title | Name | text | yes      |
      | bio   | Bio  | text | yes      |
    And the project has a content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "slug", "displayName": "Slug", "type": "text", "unique": true },
        { "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["author"] }
      ]
      """

  Scenario: Duplicating an entry creates a new draft and clears unique fields
    When "Alice" starts an "Author" entry with:
      """
      { "title": "Ada Lovelace", "bio": "First programmer" }
      """
    And "Alice" starts an "Article" entry with:
      """
      { "title": "Analytical Engine", "slug": "analytical-engine", "author": "{entry:Ada Lovelace}" }
      """
    And "Alice" duplicates the entry "Analytical Engine"
    Then the request succeeds
    And the duplicated entry has title "Analytical Engine (copy)" and cleared unique fields "slug"
    And the entry "Analytical Engine (copy)" has the stage "draft"

  Scenario: A subscriber cannot duplicate an entry
    When "Alice" starts an "Article" entry with:
      """
      { "title": "Read Only", "slug": "read-only" }
      """
    And "Bob" duplicates the entry "Read Only"
    Then the request is refused with status 403

  Scenario: Checking where an entry is used lists live referencing entries
    When "Alice" starts an "Author" entry with:
      """
      { "title": "Grace Hopper", "bio": "COBOL pioneer" }
      """
    And "Alice" starts an "Article" entry with:
      """
      { "title": "Compilers", "slug": "compilers", "author": "{entry:Grace Hopper}" }
      """
    And "Alice" starts an "Article" entry with:
      """
      { "title": "Debugging", "slug": "debugging", "author": "{entry:Grace Hopper}" }
      """
    And "Alice" deletes the entry "Debugging"
    And "Alice" checks where the entry "Grace Hopper" is used
    Then the incoming references list:
      | title     | content type | paths  |
      | Compilers | Article      | author |

  Scenario: Checking references before publishing and publishing them together
    When "Alice" starts an "Author" entry with:
      """
      { "title": "Alan Turing", "bio": "Computer scientist" }
      """
    And "Alice" starts an "Article" entry with:
      """
      { "title": "Computing Machinery", "slug": "computing-machinery", "author": "{entry:Alan Turing}" }
      """
    And "Alice" runs a publish check on "Computing Machinery" for "production"
    Then the publish check reports:
      | title       | status      | publishable |
      | Alan Turing | unpublished | yes         |
    When "Alice" publishes "Computing Machinery" to "production" with its references
    Then the request succeeds
    When "Alice" runs a publish check on "Computing Machinery" for "production"
    Then the publish check reports:
      | title       | status    | publishable |
      | Alan Turing | published | no          |
