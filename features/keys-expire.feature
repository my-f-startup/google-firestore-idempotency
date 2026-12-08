Feature: Keys expire
  As a service owner
  I want keys and responses removed after a day
  So that the collection does not grow forever

  Scenario: A key is free again after a day
    Given a request with a key finished more than 24 hours ago
    When the same key arrives
    Then the request runs as a new one
