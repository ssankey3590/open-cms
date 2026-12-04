Feature: Global fields
  A global field is a group of fields defined once for the whole project, such as an address,
  that many content types include. Changing it changes every content type that uses it, so each
  of them gets a new version, and changes that could affect their entries are confirmed first.

  Background:
    Given a project "Website" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Ethan Editor | editor |
    And the project has a global field "Address" with schema:
      """
      [
        { "uid": "street", "displayName": "Street", "type": "text" },
        { "uid": "city", "displayName": "City", "type": "text" }
      ]
      """

  Scenario: A content type includes a global field and its entries fill it in like a group
    When "Olive Owner" creates a content type titled "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "home", "displayName": "Home", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    Then the request succeeds with status 201
    And the global field "Address" is used by "Person"
    When "Olive Owner" saves a new "Person" entry with:
      """
      { "title": "Ada", "home": { "street": "1 Main St", "city": "London" } }
      """
    Then the request succeeds with status 201
    And the entry "Ada" holds exactly:
      """
      { "title": "Ada", "home": { "street": "1 Main St", "city": "London" } }
      """

  Scenario: A content type can only use a global field that exists
    When "Olive Owner" creates a content type titled "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "home", "displayName": "Home", "type": "global_field", "globalFieldUid": "location" }
      ]
      """
    Then the schema is refused with the issues:
      | path             | message                                |
      | 1.globalFieldUid | Global field "location" does not exist |

  Scenario: A change makes a new version of every content type that uses it
    Given the project has a content type "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "home", "displayName": "Home", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    And the project has a content type "Office" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "location", "displayName": "Location", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    And the project has a content type "Page" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    When "Olive Owner" saves the global field "Address" with schema:
      """
      [
        { "uid": "street", "displayName": "Street", "type": "text" },
        { "uid": "city", "displayName": "City", "type": "text" },
        { "uid": "zip", "displayName": "ZIP code", "type": "text" }
      ]
      """
    Then the request succeeds
    And the response contains:
      """
      { "version": 2, "usedBy": [{ "uid": "office", "title": "Office" }, { "uid": "person", "title": "Person" }] }
      """
    And the content type "Person" is at version 2
    And the content type "Office" is at version 2
    And the content type "Page" is at version 1
    And the history of the content type "Person" lists:
      | version | reason               | by          |
      | 2       | global_field_updated | Olive Owner |
      | 1       | created              | Olive Owner |

  Scenario: Changes that affect the entries of content types using it are confirmed first
    Given the project has a content type "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "home", "displayName": "Home", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    When "Olive Owner" saves the global field "Address" with schema:
      """
      [{ "uid": "street", "displayName": "Street", "type": "text" }]
      """
    Then the save asks to confirm these changes:
      | field | change                                                |
      | City  | Removed (uid "city"). Existing values will be hidden. |
    And the response contains:
      """
      { "details": { "usedBy": [{ "uid": "person", "title": "Person" }] } }
      """
    When "Olive Owner" confirms the changes
    Then the request succeeds
    And the content type "Person" is at version 2

  Scenario: A global field can't contain another global field or modular blocks
    When "Olive Owner" creates a global field titled "Contact" with schema:
      """
      [
        { "uid": "name", "displayName": "Name", "type": "text" },
        { "uid": "address", "displayName": "Address", "type": "global_field", "globalFieldUid": "address" },
        { "uid": "notes", "displayName": "Notes", "type": "blocks", "blocks": [
          { "uid": "note", "displayName": "Note", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path             | message                                          |
      | 1.globalFieldUid | A global field cannot contain another global field |
      | 2.type           | A global field can’t contain a blocks field      |

  Scenario: A global field in use can't be deleted
    Given the project has a content type "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "home", "displayName": "Home", "type": "global_field", "globalFieldUid": "address" }
      ]
      """
    When "Olive Owner" deletes the global field "Address"
    Then the request is refused with status 409
    And the error message contains "Used by Person. Remove it from those content types first."
    When "Olive Owner" deletes the content type "Person"
    And "Olive Owner" deletes the global field "Address"
    Then the request succeeds with status 204

  Scenario: A save based on an older version is refused
    Given "Olive Owner" saves the global field "Address" with schema:
      """
      [
        { "uid": "street", "displayName": "Street", "type": "text" },
        { "uid": "city", "displayName": "City", "type": "text" },
        { "uid": "zip", "displayName": "ZIP code", "type": "text" }
      ]
      """
    When "Olive Owner" saves the global field "Address" with:
      """
      { "version": 1, "schema": [{ "uid": "street", "displayName": "Street", "type": "text" }] }
      """
    Then the request is refused with status 409 and code "stale_version"
    And the error message contains "changed by someone else"

  Scenario: Only people who may manage global fields change them
    When "Ethan Editor" creates a global field titled "Contact" with schema:
      """
      [{ "uid": "name", "displayName": "Name", "type": "text" }]
      """
    Then the request is refused with status 403
    When "Ethan Editor" deletes the global field "Address"
    Then the request is refused with status 403
    When "Olive Owner" creates a global field titled "Contact" with schema:
      """
      [{ "uid": "name", "displayName": "Name", "type": "text" }]
      """
    Then the request succeeds with status 201
    And the response contains:
      """
      { "uid": "contact", "title": "Contact", "version": 1 }
      """
