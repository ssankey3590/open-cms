Feature: Auto IDs in entries
  Items of a list with an Auto ID get their ID as soon as they're added: the next number
  after the highest one the list has ever given out, so a removed item's number isn't
  given again (Keep IDs). IDs an item already has are kept, so a spreadsheet of existing
  numbers can be imported as it is. The prefix comes from the content model, so an ID
  without it (or without its digits), or one two items share, is refused. A Parent ID must be the ID of another item of the list, without making a loop,
  and each item's Child IDs list the items whose parent it is, in list order.

  Anyone who may edit the entry can recount a list: closing the gaps (keeping the IDs in
  their order) or by list order. A list set to Recount automatically closes the gaps
  whenever an item is removed. Recounting updates the Parent IDs and Child IDs too.

  Background:
    Given a project "Works" with members:
      | name         | role       |
      | Olive Owner  | owner      |
      | Eddie Editor | editor     |
      | Sam Reader   | subscriber |
    And the project has a content type "Plan" with schema:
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

  Scenario: New items are numbered in list order
    When "Eddie Editor" saves a new "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "name": "Dig" }, { "name": "Pour" }] }
      """
    Then the request succeeds with status 201
    And the list "tasks" of the entry "Harbor" holds:
      | id    | name |
      | CAD-1 | Dig  |
      | CAD-2 | Pour |

  Scenario: IDs items already have are kept, and new ones come after the highest
    When "Eddie Editor" saves a new "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-7", "name": "Dig" }, { "name": "Pour" }] }
      """
    Then the list "tasks" of the entry "Harbor" holds:
      | id    | name |
      | CAD-7 | Dig  |
      | CAD-8 | Pour |

  Scenario: A removed item's number isn't given out again
    Given "Eddie Editor" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "name": "Dig" }, { "name": "Pour" }, { "name": "Paint" }] }
      """
    When "Eddie Editor" saves the entry "Harbor" with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-1", "name": "Dig" }, { "id": "CAD-2", "name": "Pour" }, { "name": "Seal" }] }
      """
    Then the list "tasks" of the entry "Harbor" holds:
      | id    | name |
      | CAD-1 | Dig  |
      | CAD-2 | Pour |
      | CAD-4 | Seal |

  Scenario: IDs with another prefix and IDs two items share are refused
    When "Eddie Editor" saves a new "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-1", "name": "a" }, { "id": "X-2", "name": "b" }, { "id": "CAD-1", "name": "c" }] }
      """
    Then the entry's values are refused with:
      | field       | message                  |
      | tasks.1.id  | Should look like CAD-1   |
      | tasks.2.id  | Already used by item 1   |

  Scenario: Child IDs list the items whose parent an item is
    When "Eddie Editor" saves a new "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "name": "Site" }, { "parent": "CAD-1", "name": "Dig" }, { "parent": "CAD-1", "name": "Pour" }] }
      """
    Then the list "tasks" of the entry "Harbor" holds:
      | id    | parent | children     | name |
      | CAD-1 |        | CAD-2, CAD-3 | Site |
      | CAD-2 | CAD-1  |              | Dig  |
      | CAD-3 | CAD-1  |              | Pour |

  Scenario: A parent must be another item of the list, without making a loop
    When "Eddie Editor" saves a new "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [
        { "id": "CAD-1", "parent": "CAD-2", "name": "a" },
        { "id": "CAD-2", "parent": "CAD-1", "name": "b" },
        { "id": "CAD-3", "parent": "CAD-3", "name": "c" },
        { "id": "CAD-4", "parent": "CAD-8", "name": "d" }
      ] }
      """
    Then the entry's values are refused with:
      | field          | message                                   |
      | tasks.0.parent | This makes a loop: CAD-1 → CAD-2 → CAD-1  |
      | tasks.1.parent | This makes a loop: CAD-2 → CAD-1 → CAD-2  |
      | tasks.2.parent | An item can’t be its own parent           |
      | tasks.3.parent | No item has the ID CAD-8                  |

  Scenario: Recounting closes the gaps, keeping the IDs in order
    Given "Eddie Editor" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-2", "name": "a" }, { "id": "CAD-5", "parent": "CAD-2", "name": "b" }, { "id": "CAD-4", "name": "c" }] }
      """
    When "Eddie Editor" recounts the IDs of "tasks" in the entry "Harbor", closing the gaps
    Then the request succeeds
    And the list "tasks" of the entry "Harbor" holds:
      | id    | parent | children | name |
      | CAD-1 |        | CAD-3    | a    |
      | CAD-3 | CAD-1  |          | b    |
      | CAD-2 |        |          | c    |
    And the latest version in the history of the entry "Harbor" is "ids_recounted"
    When "Eddie Editor" saves the entry "Harbor" with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-1", "name": "a" }, { "id": "CAD-3", "parent": "CAD-1", "name": "b" }, { "id": "CAD-2", "name": "c" }, { "name": "d" }] }
      """
    Then the list "tasks" of the entry "Harbor" holds:
      | id    | name |
      | CAD-1 | a    |
      | CAD-3 | b    |
      | CAD-2 | c    |
      | CAD-4 | d    |

  Scenario: Recounting by list order
    Given "Eddie Editor" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-2", "name": "a" }, { "id": "CAD-5", "parent": "CAD-2", "name": "b" }, { "id": "CAD-4", "name": "c" }] }
      """
    When "Eddie Editor" recounts the IDs of "tasks" in the entry "Harbor", in list order
    Then the list "tasks" of the entry "Harbor" holds:
      | id    | parent | children | name |
      | CAD-1 |        | CAD-2    | a    |
      | CAD-2 | CAD-1  |          | b    |
      | CAD-3 |        |          | c    |

  Scenario: Only people who may edit the entry can recount it
    Given "Eddie Editor" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-2", "name": "a" }] }
      """
    When "Sam Reader" recounts the IDs of "tasks" in the entry "Harbor", closing the gaps
    Then the request is refused with status 403

  Scenario: A list set to recount automatically closes the gaps when an item is removed
    Given the project has a content type "Checklist" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "steps", "displayName": "Steps", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "Step", "type": "auto_id", "options": { "prefix": "S", "recount": "on_remove" } },
          { "uid": "parent", "displayName": "After", "type": "parent_id" },
          { "uid": "text", "displayName": "Text", "type": "text" }
        ] }
      ]
      """
    And "Eddie Editor" has created a "Checklist" entry with:
      """
      { "title": "Opening", "steps": [{ "text": "Unlock" }, { "text": "Lights" }, { "parent": "S1", "text": "Till" }] }
      """
    When "Eddie Editor" saves the entry "Opening" with:
      """
      { "title": "Opening", "steps": [{ "id": "S1", "text": "Unlock" }, { "id": "S3", "parent": "S1", "text": "Till" }, { "text": "Music" }] }
      """
    Then the list "steps" of the entry "Opening" holds:
      | id | parent | text   |
      | S1 |        | Unlock |
      | S2 | S1     | Till   |
      | S3 |        | Music  |

  Scenario: Removing an item from a list that recounts automatically clears the Parent IDs that pointed at it
    Given the project has a content type "Checklist" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "steps", "displayName": "Steps", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "Step", "type": "auto_id", "options": { "prefix": "S", "recount": "on_remove" } },
          { "uid": "parent", "displayName": "After", "type": "parent_id" },
          { "uid": "children", "displayName": "Then", "type": "child_ids" },
          { "uid": "text", "displayName": "Text", "type": "text" }
        ] }
      ]
      """
    And "Eddie Editor" has created a "Checklist" entry with:
      """
      { "title": "Opening", "steps": [{ "text": "Unlock" }, { "parent": "S1", "text": "Lights" }, { "parent": "S2", "text": "Till" }, { "parent": "S1", "text": "Music" }] }
      """
    Then the list "steps" of the entry "Opening" holds:
      | id | parent | children | text   |
      | S1 |        | S2, S4   | Unlock |
      | S2 | S1     | S3       | Lights |
      | S3 | S2     |          | Till   |
      | S4 | S1     |          | Music  |
    When "Eddie Editor" saves the entry "Opening" with:
      """
      { "title": "Opening", "steps": [{ "id": "S2", "parent": "S1", "text": "Lights" }, { "id": "S3", "parent": "S2", "text": "Till" }, { "id": "S4", "parent": "S1", "text": "Music" }] }
      """
    Then the request succeeds
    And the list "steps" of the entry "Opening" holds:
      | id | parent | children | text   |
      | S1 |        | S2       | Lights |
      | S2 | S1     |          | Till   |
      | S3 |        |          | Music  |

  Scenario: Websites get the IDs and can find entries by them
    Given "Olive Owner" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "name": "Site" }, { "parent": "CAD-1", "name": "Dig" }] }
      """
    And "Olive Owner" has created a "Plan" entry with:
      """
      { "title": "Bridge", "tasks": [{ "name": "Survey" }] }
      """
    And the entry "Harbor" has been approved
    And the entry "Harbor" has been published to "production"
    And the entry "Bridge" has been approved
    And the entry "Bridge" has been published to "production"
    And a delivery token for the "production" environment
    When the website requests "/content-types/plan/entries/{entry:Harbor}"
    Then the response contains:
      """
      { "entry": { "fields": { "tasks": [
        { "id": "CAD-1", "parent": null, "children": ["CAD-2"], "name": "Site" },
        { "id": "CAD-2", "parent": "CAD-1", "children": [], "name": "Dig" }
      ] } } }
      """
    When the website requests "/content-types/plan/entries?where=%7B%22tasks.parent%22%3A%22CAD-1%22%7D"
    Then the response's "entries" has 1 item
    And the response's "entries.0.title" is "Harbor"
