Feature: Creating and editing entries
  An entry is filled in through its content type's form and saved as you type. While it's a
  draft, required fields may stay empty, but every value that is there must be valid. A save
  never overwrites someone else's newer work, and values of fields removed from the content
  type aren't lost. What each person may do with an entry depends on their role and on who
  created it.

  Background:
    Given a project "Launch" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Carl Contributor | contributor |
      | Eddie Editor     | editor      |
      | Sam Subscriber   | subscriber  |
    And the project has a content type "Brief" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "options": { "maxLength": 20 } },
        { "uid": "due", "displayName": "Due", "type": "date", "required": true },
        { "uid": "budget", "displayName": "Budget", "type": "number", "options": { "min": 0 } },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
          { "uid": "email", "displayName": "Email", "type": "text", "options": { "format": "email" } }
        ] }
      ]
      """

  Scenario: Starting a draft with required fields still empty
    When "Cora Contributor" starts a "Brief" entry with:
      """
      { "title": "Kickoff" }
      """
    Then the request succeeds with status 201
    And the response contains:
      """
      {
        "title": "Kickoff", "version": 1, "workflowStage": "draft", "fields": { "title": "Kickoff" },
        "contentType": { "uid": "brief", "titleField": "title" },
        "createdBy": { "name": "Cora Contributor" }
      }
      """

  Scenario: Values that are there must be valid, even in a draft
    When "Cora Contributor" starts a "Brief" entry with:
      """
      { "title": "Kickoff", "budget": "lots", "contacts": [{ "email": "cora@example.com" }, { "email": "nope" }] }
      """
    Then the entry is refused with these field errors:
      | field            | error                       |
      | budget           | Enter a number              |
      | contacts.1.email | Enter a valid email address |

  Scenario Outline: A field's limits apply to drafts
    When "Cora Contributor" starts a "Brief" entry with:
      """
      <values>
      """
    Then the entry is refused with these field errors:
      | field   | error   |
      | <field> | <error> |

    Examples:
      | values                                         | field  | error                 |
      | { "title": "A title far too long to fit" }     | title  | At most 20 characters |
      | { "title": "Kickoff", "budget": -5 }           | budget | At least 0            |
      | { "title": "Kickoff", "due": "next Tuesday" }  | due    | Enter a valid date    |

  Scenario: Each save makes a new version, and the title follows the title field
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff meeting", "budget": 5 }
      """
    Then the request succeeds
    And the response contains:
      """
      { "title": "Kickoff meeting", "version": 2, "fields": { "title": "Kickoff meeting", "budget": 5 } }
      """

  Scenario: A save made on an outdated version doesn't overwrite someone else's work
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And "Eddie Editor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "budget": 100 }
      """
    When "Cora Contributor" saves version 1 of the entry "Kickoff" with:
      """
      { "title": "Kickoff", "budget": 1 }
      """
    Then the request is refused with status 409 and code "stale_version"
    And the error message contains "changed by someone else"
    And the entry "Kickoff" has the values:
      """
      { "budget": 100 }
      """

  Scenario: Values of a field removed from the content type are kept, hidden
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "budget": 10 }
      """
    And the "Brief" content type has dropped its "budget" field
    When "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Still here" }
      """
    Then the request succeeds
    And the response contains:
      """
      { "fields": { "title": "Still here", "budget": 10 }, "hiddenFields": ["budget"], "contentTypeVersion": 2 }
      """

  Scenario: A field put back shows its values again
    Given "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "budget": 10 }
      """
    And the "Brief" content type has dropped its "budget" field
    And "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff" }
      """
    And the "Brief" content type has got its "budget" field back
    When "Cora Contributor" opens the entry "Kickoff"
    Then the response contains:
      """
      { "fields": { "title": "Kickoff", "budget": 10 }, "hiddenFields": [] }
      """

  Scenario Outline: What each person may do with someone's entry
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "<person>" opens the entry "Kickoff"
    Then the entry's actions for them are:
      | edit    | <edit>    |
      | delete  | <delete>  |
      | publish | <publish> |
      | export  | <export>  |
      | moves   | <moves>   |

    Examples:
      | person           | edit | delete | publish | export | moves             |
      | Cora Contributor | yes  | yes    | no      | yes    | Submit for review |
      | Carl Contributor | no   | no     | no      | yes    |                   |
      | Eddie Editor     | yes  | yes    | no      | yes    | Submit for review |
      | Sam Subscriber   | no   | no     | no      | no     |                   |
      | Olive Owner      | yes  | yes    | yes     | yes    | Submit for review |

  Scenario: Nobody can save over an entry they may not edit
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "Carl Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Mine now" }
      """
    Then the request is refused with status 403
    And the entry "Kickoff" has the values:
      """
      { "title": "Kickoff" }
      """

  Scenario Outline: Who may delete an entry
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "<person>" deletes the entry "Kickoff"
    Then the request is refused with status 403

    Examples:
      | person           |
      | Carl Contributor |
      | Sam Subscriber   |

  Scenario: Deleting an entry moves it to the Trash
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And "Cora Contributor" has created a "Brief" entry titled "Wrap-up"
    When "Cora Contributor" deletes the entry "Kickoff"
    Then the request succeeds with status 204
    And the entry "Kickoff" can no longer be found
    When "Eddie Editor" deletes the entry "Wrap-up"
    Then the request succeeds with status 204
    When "Olive Owner" opens the Trash
    Then the Trash lists:
      | title   | deleted by       |
      | Wrap-up | Eddie Editor     |
      | Kickoff | Cora Contributor |

  Scenario: Subscribers read entries but can't start them
    Given "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "Sam Subscriber" opens the entry "Kickoff"
    Then the request succeeds
    When "Sam Subscriber" starts a "Brief" entry with:
      """
      { "title": "Mine" }
      """
    Then the request is refused with status 403

  Scenario: People outside the project can't tell an entry exists
    Given a user "Uma Outsider"
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    When "Uma Outsider" opens the entry "Kickoff"
    Then the request is refused with status 404
