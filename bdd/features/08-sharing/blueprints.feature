Feature: Blueprints
  The Blueprints card of a project's content model lists ready-made content types and global
  fields to add: the built-in ones that come with OpenCMS, such as the BOSS document, and
  the items in the team library. Adding one gives the project its own copy, checked like any
  content type saved in the builder, so it works exactly like one the project made itself.

  Background:
    Given a team "Northwind" with members:
      | name      | role  |
      | Ada Admin | admin |
    And a project "Proposals" in team "Northwind" with members:
      | name        | role   |
      | Olive Owner | owner  |
      | Al Admin    | admin  |
      | Ed Editor   | editor |

  Scenario: Every project is offered the built-in BOSS document
    When "Olive Owner" lists the project's blueprints
    Then the request succeeds
    And the blueprints offered are:
      | source   | kind         | uid  | title         |
      | built_in | content_type | boss | BOSS document |

  Scenario: Adding the BOSS document gives the project its content type, form steps and template
    When "Olive Owner" adds the built-in "BOSS document" blueprint to the project
    Then the request succeeds with status 201
    And the response contains:
      """
      { "kind": "content_type", "uid": "boss" }
      """
    And the project "Proposals" has a content type "boss" titled "BOSS document" at version 1
    And the "boss" content type of project "Proposals" has the form steps "Project info, Revision history, Intro & purpose, Measures of success, Project profile, Risks, Stakeholders, Context, Events, Assumptions & notes"
    And the "boss" content type of project "Proposals" has the document templates "BOSS"

  Scenario: Entries of an added blueprint are checked like any other
    Given the built-in "BOSS document" blueprint has been added to the project
    And "Olive Owner" has created a "BOSS" entry with:
      """
      { "project_title": "WidgetTracker" }
      """
    When "Olive Owner" moves the entry "WidgetTracker" to "in review"
    Then the request is refused with status 400 and code "invalid_entry"

  Scenario: The copy belongs to the project
    Given the built-in "BOSS document" blueprint has been added to the project
    And "Olive Owner" has renamed the "boss" content type of project "Proposals" to "Supplement"
    And a project "Bids" in team "Northwind" with members:
      | name        | role  |
      | Olive Owner | owner |
    When "Olive Owner" adds the built-in "BOSS document" blueprint to the project
    Then the request succeeds with status 201
    And the project "Bids" has a content type "boss" titled "BOSS document" at version 1
    And the project "Proposals" has a content type "boss" titled "Supplement" at version 2

  Scenario: A project can't add a blueprint whose UID it already uses
    Given the built-in "BOSS document" blueprint has been added to the project
    When "Olive Owner" adds the built-in "BOSS document" blueprint to the project
    Then the request is refused with status 409
    And the error message contains "This project already has a content type with uid \"boss\""

  Scenario Outline: Adding a content type takes managing content types and templates
    When "<person>" adds the built-in "BOSS document" blueprint to the project
    Then the request <outcome>

    Examples:
      | person      | outcome                     |
      | Olive Owner | succeeds with status 201    |
      | Al Admin    | succeeds with status 201    |
      | Ed Editor   | is refused with status 403  |

  Scenario: People who can't change the content model don't see the blueprints
    When "Ed Editor" lists the project's blueprints
    Then the request is refused with status 403

  Scenario: An unknown blueprint isn't found
    When "Olive Owner" sends POST "/api/projects/{project}/blueprints/nothing-like-it"
    Then the request is refused with status 404
    And the error message contains "Blueprint not found"
