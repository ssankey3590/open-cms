Feature: References
  A reference field links an entry to other entries, such as an article's author. It names the
  content types it may link to, and every save checks that each link points at an entry of this
  project of one of those types. Deleting a linked entry is allowed: the link then shows as
  missing, and stays through later saves of a draft, but has to be removed before review or
  publishing. A content type other content types link to can't be deleted.

  Background:
    Given a project "Website" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Company" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a content type "Person" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["person"] },
        { "uid": "related", "displayName": "Related", "type": "reference", "refTo": ["article"], "multiple": true }
      ]
      """
    And "Olive Owner" has created a "Person" entry titled "Ada"
    And "Olive Owner" has created a "Company" entry titled "Acme"

  Scenario: A reference field links to content types of the project, its own included
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "nowhere", "displayName": "Nowhere", "type": "reference", "refTo": [] }
      ]
      """
    Then the schema is refused with the issues:
      | path    | message                                     |
      | 1.refTo | Choose at least one content type to link to |
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "owner", "displayName": "Owner", "type": "reference", "refTo": ["team_member", "person", "person"] }
      ]
      """
    Then the schema is refused with the issues:
      | path      | message                               |
      | 1.refTo.0 | There's no content type "team_member" |
      | 1.refTo.2 | "person" is listed twice              |
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "parent", "displayName": "Parent", "type": "reference", "refTo": ["page"] }
      ]
      """
    Then the request succeeds with status 201

  Scenario: Linking to an entry of an allowed content type
    When "Olive Owner" saves a new "Article" entry with:
      """
      { "title": "Engines", "author": "{entry:Ada}" }
      """
    Then the request succeeds with status 201
    And the response contains:
      """
      { "referenced": { "{entry:Ada}": { "title": "Ada", "contentTypeUid": "person" } } }
      """

  Scenario: Links to entries of other content types are refused
    When "Olive Owner" saves a new "Article" entry with:
      """
      { "title": "Engines", "author": "{entry:Acme}" }
      """
    Then the entry's values are refused with:
      | field  | message                                                  |
      | author | That entry is of a content type this field can’t link to |

  Scenario: Links to entries of another project are refused
    Given a project "Intranet" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Person" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created a "Person" entry titled "Elsewhere"
    And the project "Website" is the current project
    When "Olive Owner" saves a new "Article" entry with:
      """
      { "title": "Engines", "author": "{entry:Elsewhere}" }
      """
    Then the entry's values are refused with:
      | field  | message                    |
      | author | That entry no longer exists |

  Scenario: A link must be an entry id
    When "Olive Owner" saves a new "Article" entry with:
      """
      { "title": "Engines", "related": ["not-an-id"] }
      """
    Then the entry's values are refused with:
      | field     | message        |
      | related.0 | Choose an entry |

  Scenario: Deleting a linked entry is allowed, and the link shows as missing
    Given "Olive Owner" has created a "Article" entry with:
      """
      { "title": "Engines", "author": "{entry:Ada}" }
      """
    When "Olive Owner" deletes the entry "Ada"
    Then the request succeeds
    And the entry "Engines" holds:
      """
      { "author": "{entry:Ada}" }
      """
    And the entry "Engines" shows links to "nothing"

  Scenario: A missing link stays through draft saves but must go before review or publishing
    Given "Olive Owner" has created a "Article" entry with:
      """
      { "title": "Engines", "author": "{entry:Ada}" }
      """
    And "Olive Owner" has deleted the entry "Ada"
    When "Olive Owner" saves the entry "Engines" with:
      """
      { "title": "Analytical engines", "author": "{entry:Ada}" }
      """
    Then the request succeeds
    When "Olive Owner" moves the entry "Analytical engines" to "in review"
    Then the entry's values are refused with:
      | field  | message                                     |
      | author | That entry no longer exists; remove the link |
    When "Olive Owner" publishes the entry "Analytical engines" to "production"
    Then the entry's values are refused with:
      | field  | message                                     |
      | author | That entry no longer exists; remove the link |
    When "Olive Owner" saves the entry "Analytical engines" with:
      """
      { "title": "Analytical engines" }
      """
    And "Olive Owner" moves the entry "Analytical engines" to "in review"
    Then the request succeeds

  Scenario: A draft can't add a link to a deleted entry
    Given "Olive Owner" has created a "Article" entry titled "Engines"
    And "Olive Owner" has created a "Person" entry titled "Grace"
    And "Olive Owner" has deleted the entry "Grace"
    When "Olive Owner" saves the entry "Engines" with:
      """
      { "title": "Engines", "author": "{entry:Grace}" }
      """
    Then the entry's values are refused with:
      | field  | message                     |
      | author | That entry no longer exists |

  Scenario: A content type others link to can't be deleted
    When "Olive Owner" deletes the content type "Person"
    Then the request is refused with status 409 and code "referenced"
    And the response contains:
      """
      { "details": { "by": ["Article"] } }
      """
    And the error message contains "Reference fields in Article link to this content type. Change them first."

  Scenario: Links from inside a global field also keep a content type from being deleted
    Given the project has a global field "Byline" with schema:
      """
      [{ "uid": "writer", "displayName": "Writer", "type": "reference", "refTo": ["company"] }]
      """
    When "Olive Owner" deletes the content type "Company"
    Then the request is refused with status 409 and code "referenced"
    And the response contains:
      """
      { "details": { "by": ["Byline"] } }
      """

  Scenario: No longer linking to a content type is a change to confirm
    When "Olive Owner" saves the content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["company"] },
        { "uid": "related", "displayName": "Related", "type": "reference", "refTo": ["article"], "multiple": true }
      ]
      """
    Then the save asks to confirm these changes:
      | field  | change                    |
      | Author | No longer links to person |
