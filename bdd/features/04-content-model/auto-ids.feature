Feature: Auto IDs in lists
  A list of groups (a group with multiple items) can number its items with an Auto ID
  field: each item gets an ID such as "CAD-7" as soon as it's added, and nobody types it.
  The Prefix ("CAD-") is set here, in the content model, and comes before every number:
  entries show it already filled in and can't change it. It uses letters, digits, spaces and
  - _ . / : only, at most 30 characters, and may be left empty for plain numbers. Digits
  pads the number with zeros (3 digits: "CAD-007"). Numbering starts at the start number
  (1 unless set) in each entry.

  Keep IDs (the default) never gives a number out twice, even after its item is removed;
  Recount automatically closes the gaps whenever an item is removed.

  A list with an Auto ID can also have a Parent ID field (the ID of another item of the same
  list) and a Child IDs field (filled in automatically with the IDs of the items whose
  parent it is). An Auto ID's list sits directly in the content type, not in another list,
  modular blocks, a global field, a section or a reusable block, and isn't translatable.

  Background:
    Given a project "Works" with members:
      | name        | role  |
      | Olive Owner | owner |

  Scenario: A list numbers its items, with parents and children
    When "Olive Owner" creates a content type titled "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "CAD-", "digits": 3, "start": 1, "recount": "manual" } },
          { "uid": "parent", "displayName": "Parent", "type": "parent_id" },
          { "uid": "children", "displayName": "Children", "type": "child_ids" },
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ]
      """
    Then the request succeeds with status 201
    And the response contains:
      """
      { "schema": [{ "uid": "title" }, { "uid": "tasks", "fields": [
        { "uid": "id", "type": "auto_id", "options": { "prefix": "CAD-", "digits": 3, "start": 1, "recount": "manual" } },
        { "uid": "parent", "type": "parent_id" },
        { "uid": "children", "type": "child_ids" },
        { "uid": "name" }
      ] }] }
      """

  Scenario: Where Auto IDs, Parent IDs and Child IDs can go
    When "Olive Owner" creates a content type titled "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "code", "displayName": "Code", "type": "auto_id", "options": { "prefix": "C-" } },
        { "uid": "phases", "displayName": "Phases", "type": "group", "multiple": true, "fields": [
          { "uid": "steps", "displayName": "Steps", "type": "group", "multiple": true, "fields": [
            { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "S-" } }
          ] }
        ] },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "T-" } },
          { "uid": "other", "displayName": "Other ID", "type": "auto_id", "options": { "prefix": "O-" } }
        ] },
        { "uid": "notes", "displayName": "Notes", "type": "group", "multiple": true, "fields": [
          { "uid": "parent", "displayName": "Parent", "type": "parent_id" },
          { "uid": "children", "displayName": "Children", "type": "child_ids" }
        ] },
        { "uid": "names", "displayName": "Names", "type": "group", "multiple": true, "localized": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "N-" } }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path                     | message                                                                                                    |
      | 1.type                   | An Auto ID goes directly in a list of groups                                                               |
      | 2.fields.0.fields.0.type | A list with Auto IDs can’t be inside another list, modular blocks, a global field, a section or a reusable block |
      | 3.fields.1.type          | A list can have one Auto ID                                                                                |
      | 4.fields.0.type          | Add an Auto ID to this list first                                                                          |
      | 4.fields.1.type          | Add an Auto ID to this list first                                                                          |
      | 5.localized              | A list with Auto IDs can’t be translatable                                                                 |

  Scenario: Auto IDs, Parent IDs and Child IDs hold one value and are never required
    When "Olive Owner" creates a content type titled "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "required": true, "options": { "prefix": "T-" } },
          { "uid": "parent", "displayName": "Parent", "type": "parent_id", "multiple": true }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path              | message                          |
      | 1.fields.0.required | Auto ID fields can’t be required |
      | 1.fields.1.multiple | Parent ID fields hold one value  |

  Scenario Outline: The prefix uses plain characters, and digits is a whole number from 1 to 10
    When "Olive Owner" creates a content type titled "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "<prefix>", "digits": <digits> } }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path                         | message   |
      | 1.fields.0.options.<setting> | <message> |

    Examples:
      | prefix                          | digits | setting | message                                        |
      | CAD#                            | 1      | prefix  | Use only letters, digits, spaces and - _ . / : |
      | <b>                             | 1      | prefix  | Use only letters, digits, spaces and - _ . / : |
      | ABCDEFGHIJKLMNOPQRSTUVWXYZABCD- | 1      | prefix  | At most 30 characters                          |
      | CAD-                            | 0      | digits  | Enter a whole number from 1 to 10              |
      | CAD-                            | 11     | digits  | Enter a whole number from 1 to 10              |

  Scenario: Adding an Auto ID numbers the items entries already have, in list order
    Given the project has a content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "name": "Dig" }, { "name": "Pour" }] }
      """
    When "Olive Owner" saves the content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "CAD-", "digits": 3 } },
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ]
      """
    Then the request succeeds
    And the list "tasks" of the entry "Harbor" holds:
      | id      | name |
      | CAD-001 | Dig  |
      | CAD-002 | Pour |
    And the latest version in the history of the entry "Harbor" is "ids_assigned"

  Scenario: Changing the prefix or digits asks first, then rewrites the IDs, parents and children
    Given the project has a content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "CAD-" } },
          { "uid": "parent", "displayName": "Parent", "type": "parent_id" },
          { "uid": "children", "displayName": "Children", "type": "child_ids" },
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "name": "Site" }, { "parent": "CAD-1", "name": "Dig" }] }
      """
    When "Olive Owner" saves the content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "T-", "digits": 2 } },
          { "uid": "parent", "displayName": "Parent", "type": "parent_id" },
          { "uid": "children", "displayName": "Children", "type": "child_ids" },
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ]
      """
    Then the save asks to confirm these changes:
      | field      | change                                                  |
      | Tasks › ID | Now writes IDs like T-01: existing IDs will be rewritten |
    When "Olive Owner" confirms the changes
    Then the request succeeds
    And the list "tasks" of the entry "Harbor" holds:
      | id   | parent | children | name |
      | T-01 |        | T-02     | Site |
      | T-02 | T-01   |          | Dig  |
