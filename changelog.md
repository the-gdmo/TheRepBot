# Changelog for RepBot
## 31.7.15
* Update to latest devvit version
* Make the "Enable/Disable Bot" and "Enable Redis Statistics" sliding boolean bars instead of dropdowns
## 31.7.13
* Add button to enable or disable the bot (**NOTE: From v31.7.13 on, new or upgraded installations that add this feature must have the "Enable/Disable Bot" set to true to actually work (ie "Enable Bot" selected in the dropdown**))
* Add backend method to allow [my developer](https://reddit.com/u/ryry50583583) to check redis storage data without running the rest of the code (running this setting in your own subreddit won't do anything for you if you aren't [my developer](https://reddit.com/u/ryry50583583))
* Do massive overhaul to settings logic and enforce certain settings to contain content that didn't previously have it
* Make pinned comments get updated by the bot if "Comment on Moderator, Super Awarder, Legend, or Guardian Replies?" is set to true and displays the ranks of users who have commented (Moderators, Guardians, Legends, Super Awarders in this order top to bottom)
* Add guardians and legends to the available labels
* Users who receive "Legend Threshold" amount of awards become a legend and get a special flair
* Make custom leaderboard post fully interactable on all devices (previous was too large to fit)
* Slightly modify colors on custom leaderboard post
## 31.7.9
* Bring back the ability to see bot responses
* Make all events work properly
## 31.7.8
* Fix custom leaderboard post to be viewable on (hopefully) all devices without scrolling (checked an iphone 12 and s26 ultra and it works fine there)
* Fix flair formatting `symbol` placeholder (previous called the point name by accident)
* Make flair formatting placeholders case-insensitive and work properly
## 31.7.6
* Remove error logging from update checker if it is a Invalid Version (backend thing to remove excessive modmail notifications from test subreddit)
* Fixed an issue where comments wouldn't register with the bot due to code not handling any form of permissions due to "everyone" not being handled
## 31.7.3
* Slightly alter wording of leaderboard custom post heading (ie, switched to "RepBot Leaderboard" instead of "The RepBot Leaderboard")
## 31.7.0
* Update to latest devvit version
* Refactor all code to work with Devvit Web (previous was blocks, which will eventually be fully deprecated)
* Remove wiki leaderboard options for the time being. You won't be able to stop the leaderboard from updating at this point in time
## 31.6.25
* Move `"[RepBot] - Set Flair Management For Specified User"` to subreddit mod menu only as it can target any user and didn't make sense in post/comment contexts
* Add `"Super Awarder Settings"` section to settings (a way to award users via flair for a specified amount of awards given to users)
* User can only become a super awarder after they award the point that gets them above the "Super Awarder Threshold"
## 31.6.24
* Making sure the leaderboard updating function runs (doesn't run after app upgrade for all previous versions)
## 31.6.23
* Remove a bunch of logging from upgrade notifier and mod digest files (makes it easier for me to check subreddit logs)
* "Current Wiki Permissions" was removed from the settings for "Wiki Leaderboard Mode" (if this isn't fixed, it will default to "Default settings for wiki")
* "Wiki Leaderboard Mode" will say "Select an option" if you had it set to "Current Wiki Permissions" after updating
* Make mod digest sending actually work (for some reason didn't as far as I can tell)
## 31.6.18
* Fix default message for "Mod Only Disallowed Message" and slightly alter default wording for all "x Disallowed Message"s
* Add a default value to "Notify on mod award fail" (for some reason there wasn't one)
* Update to latest devvit version
## 31.6.16
* Make all digests go into the mod notifications inbox (previous was mod discussions, which isn't easily visible)
* Fix mod digest formatting
* Fix certain backend keys (sending it now so it's not something that breaks your sub in the future)
## 31.6.9
* Update to latest devvit version
* Add mod digest to give mods info about actions taken using RepBot (eg how many points were awarded in the timespan overall, how many were awarded by mods, how many awarded by non-mods, etc.)
* Add upgrade notification capability
## 31.6.8
* Fix "Unrestricted Posting Message" to apply to all subreddits. Previous was related to r/FindTheSniper
## 31.6.7
* Remove "fs" package from logger file (backend change)
## 31.6.6
* Make main leaderboard page prioritize the user's actual reddit handle
## 31.6.4
* Add "Transfer wiki page" menuitem to subreddit burger/mod menu
* Make wiki page content trump redis data
## 31.6.2
* Change latest user page url to Old Reddit version of the page
## 31.6.1
* Make a way for mods to set the given/received stats for a user (this can be useful if you need to remove bad data or if the wikipage data is off (this would only happen if the data from your original page at `wiki/user/username` (the page I initially used for all user data) doesn't transfer))
## 31.6.0
* Make an awardee wikipage rollover in case the user's current wikipage is at max text capacity
* A link will be included at the top of all old pages informing the user of the most recent wikipage
## 31.5.29
* Make an awardee's wikipage be updated even if flair management is disabled for them
## 31.5.20
* Update to latest devvit version
## 31.5.19
* Make it so that user score will properly be managed if the user's flair is not managed
## 31.5.18
* Add changelog
* Change version formatting (`##` instead of `###`)
## 31.5.17
* Make it so that user score will properly be managed if the user's flair is managed, but they don't have a numeric flair
## 31.5.16
* Fix formatting in default "Unrestricted Posting Message" and "Initial Post Restriction Message" templates
* Inform users that all placeholders support single and double curly braces on "Unrestricted Posting Message"
## 31.5.15
* Fix typo in default "Unrestricted Posting Message" template
## 31.5.13
* Add placeholders to help text of "Unrestricted Posting Message"
## 31.5.12
* Add message for if a user makes a post while post restriction is disabled
* Update to latest devvit version
## 31.5.8
* Make it so all number fields only have to be larger than 0 (excludes leaderboard size)
* Format leaderboard wiki page with commas separating values in the thousand, million, etc. range
## 31.5.7
* Make it so all number fields only have to be larger than 0
## 31.5.5
* Make double and single curly braces work properly for all placeholders
* Update settings page to show all placeholders without curly braces
## 31.5.4
* Fix formatting on placeholder replacements
* Fix formatting appearance in settings page for "Supported Placeholders"
## 31.5.3
* Remove all references to upgrade notifier jobs/crons
## 31.5.2
* Make all template defaults and placeholders use single curly braces
## 31.5.1
* Comment out all upgrade notifier code (not working as expected)
* Make it so that if the "Wiki Leaderboard Mode" is set to "Current Wiki Settings", the leaderboard page's settings won't be changed by the bot
## 31.5.0
* Make upgrade notifier check for updates every 60 seconds
* Allow single or double curly braces for all placeholders
* Make every regex check replace all occurrences of the placeholder with the value of the placeholder
* Make wiki page permission levels be properly adjusted based on the "Wiki Leaderboard Mode" setting
* If "Wiki Leaderboard Mode" is set to off, skip leaderboard updates
* Remove all alternate command logic (couldn't figure out how to fix it)
## 31.4.0
* Fixed an issue where the bot wasn't sending responses to awarded points
## 31.3.0
*  Make all placeholders be replaced if there are multiple copies (previously would only replace the first occurrance)
## 31.2.3
* Make all placeholders case insensitive
## 31.2.2
* Add requirements placeholder to "initial message to restricted users"
## 31.2.1
* Make it so user flair management can actually be disabled
## 31.2.0
* Make it so that a user's flair can display where they rank on the leaderboard even if they don't appear on the leaderboard wikipage
## 31.1.4
* Fix {{awardeePage}} to properly link to the awardee wikipage in normal command
## 31.1.3
* Readd {{commandsWithOr}} and {{commandsWithAnd}} placeholders
* Update placeholders section to display the above placeholders
## 31.1.0
* Remove all alternate command logic
* Allow bot to update flair based on current numeric value (even if flair is different than the bot's internal key)
* Change {{commandsWithOr}} and {{commandsWithAnd}} placeholders back to just {{commands}}
## 31.0.0
* Make comment already awarded check contain the subreddit as well (for some reason, some comments will trigger the already awarded response even if it hasn't)
* Make alternate command work properly
## 30.4.0
* Remove comment triggers from upgrade notification (was using for testing purposes)
## 30.3.0
* Add {{commandsWithOr}} and {{commandsWithAnd}} placeholders
* Update settings to reflect the above
* Make update notifications work properly
## 30.1.0
* Improve formatting on "commands" placeholder (ie, last option will have an 'and' before it and it's a comma-separated list if there is more than 2 triggers specified)
## 30.0.0
* Make it so that commands will register properly (accidentally had it where it would only register if the comment contained the command in all lowercase previously)
* Remove "Treat user commands as regular expressions" from settings as it wasn't actually used in the code
* Update to the latest version of devvit
## 29.1.2
* Make settings page accurately display leaderboard wiki page capacity
## 29.1.1
* Change leaderboard wiki page capacity to 10,000 entries (will only update once a point is awarded to someone)
## 29.1.0
* Make alternate command fail message actually link properly
## 29.0.0
* Make custom leaderboard length allow up to 1,000 entries (will only update once a point is awarded to someone)
* Remove "Summary Message Settings" group
## 28.0.1
* Remove inaccurate statement from v28.0.0
## 28.0.0
* Sunset custom leaderboard post (Support is being deprecated by Reddit after June 2026)
* If you have a leaderboard post on your subreddit currently, it will stop working once you update from this version onwards.
## 27.3.0
* Add manual username entry (only available in burger menu of main subreddit page (ie not on a post or comment))
* Make entry for flair management option (ie "enabled"/"disabled") case-insensitive
## 27.2.0
* Allow mods to set whether their own flair or others' should be edited by the bot when they receive an award
* Allow mods to check whether a user has this toggle enabled or not
## 27.1.1
* Update message content to work properly if an alternate award fail occurs (sent as a modmail which the subreddit can click the "contact my developer" to send to my creator)
## 27.1.0
* Add "Moderators and Post Authors" option to "Who can award points?"
* Add notify and message setting for "Moderators and Post Authors" option
## 27.0.0
* Make Post Author check actually work in terms of awarding logic if "Who can award points?" is set to "Moderators, Superusers, and Post Author (OP)"
* Upload profile icon (possible as of Devvit 0.12.24)
## 26.1.1
* Allow mods to notify the developer if they receive a modmail notifying them of an error with bot command handling
## 26.1.0
* Fix regex issue where certain characters weren't escaped correctly (would make it so certain commands won't register for users)
* Make alternate command actually work
## 25.2.0
* Guarantee the mod info page is created and populate it regardless of whether the content matches the template
* Update the page if any edits exist (checked every minute)
## 25.1.0
* Reduce leaderboard user listing to be maxed at 500
* Add mod info wiki page regarding how the leaderboard post works (linked in all new leaderboard posts)
## 25.0.0
* Make leaderboard allow mods to choose how many users to display properly
* Change leaderboard viewing options to be 1-6 (previous would be too long to read all of them for all but 5)
## 24.2.0
* Make help button on leaderboard link to point system explanation page (if one is specified in "Point System Help Page")
* Make help button not appear if there is no point system explanation page defined
* Add comment notifying mods that they need to create a new leaderboard post if they add a point system explanation page or remove the explanation page
## 24.1.1
* Update to latest devvit version (3/23/26)
## 24.1.0
* Change leaderboard post formatting/colors to be compatible with light and dark mode reddit
* You must create a new leaderboard post for this to take effect
* Add old bot versions back to README
## 24.0.1
* Remove comment reply locking from all comment types (ie comment awarding the point, comment receiving the award, and the bot response)
## 24.0.0
* Massive refactoring of code and custom post to work with Devvit Web with help from u/Beach-Brews
## 23.0.0
* Fix trigger calls so that new comments will be registered by thanks event (doesn't work correctly USE 24.0.0 or later)
## 22.0.0
* Update to latest devvit version
* Migrate code away from Blocks
## 22.1.0
* Make it so mods can only make the leaderboard post if the users displayed is 20 or less
* Make sure that RepBot can't be restricted by new leaderboard posts regardless of whether or not mods are exempt from awarding
## 22.0.0
* Update to latest devvit version
## 21.0.1
* Separate mod award logic from trusted user so people can tell whether it is a mod or superuser using the mod/trusted user award command
* Add settings to supplement this
## 20.0.1
* Update to latest devvit version
* Lock all comments related to the awarding process (ie awarder's comment, comment being awarded, and the bot's response)
## 19.2.0
* Fix dming logic (previous would infinitely loop even if you confirmed your intent)
## 19.0.0
* Fix awarding logic so only one point can be given to a comment (previously would allow infinite awards)
* Fix awarding logic for mod commands to work as intended
* NOTE: ALTERNATE COMMANDS WILL NOT WORK. I AM NOT FIXING THEM AT THIS TIME.
## 18.1.3
* Update to devvit 0.12.12
## 18.1.2
* Make the repinning option notify the moderator if the comment they are trying to pin is already pinned
## 18.1.1
* Make it so that comments by u/therepbot can be repinned if they are unpinned for whatever reason
* This option will appear in the moderator actions of comments and will only work on top-level comments (ie must be in response to the post and not a comment)
## 18.1.0
* Add `Check User Restriction` option for mods to see if a user is restricted or not via a toast
* `Check User Restriction` will say that mods are exempt if mods are exempt from awarding requirement
## 18.0.1
* Make it so `Check Posting Restriction` toast will tell mods they are exempt if they are exempt from awarding requirement
## 18.0.0
* Make it so mods can set a post flair for the top post of the month (registers the first of every month 00:00 UTC and only registers posts from the last 30 days)
* Post flair can use an optional CSS Class or template ID (template ID is prioritized)
* Text is required in the "Flair text to use for the Post Of The Month" setting if Post Of The Month is enabled or it won't set post flair
* CSS Class and template ID will pull the color of the flair being used **ONLY**, not the text of the flair
## 17.0.2
* Update to the most recent Reddit API version for various modules
## 17.0.1
* Make the award checking on posts accurately portray if the user isn't restricted with the bot (improper checking before)
## 17.0.0
* Add an option to check awards required to be unrestricted via burger menu within posts (will appear as a toast on the bottom of your screen)
* Award checking can be done any post regardless of who created the post
## 16.6.0
* Make it so bot will lift restriction and send restriction lifted message correctly
* Make it so bot will notify users correctly when they try to award points to a commentor, but don't have permission to
## 16.5.0
* Make it so bot won't respond on non-command comments on posts with disallowed flair
## 16.4.0
* Remove bot logic where non-command comments would be treated as commands
## 16.3.0
* Reimplement and fix non-flaired post logic to work
## 16.2.0
* Remove non-flaired post settings
* Make it so that the bot will notify if a post has a disallowed flair and not award points on such posts (unflaired posts cannot be disallowed)
## 16.1.0
* Fix leaderboard placeholder formatting on mod and alt command messages
## 16.0.1
* Make bot notify user if they send a command within alt, quote, or spoiler text
* Allow user to edit the comment that caused the message with "CONFIRM" in all caps to stop future messages about this usage
## 16.0.0
* Make it so alternate command award can be used without issue
* Make it so users aren't infinitely put into a restriction key loop
* Add customizable message for when someone tries to award the post author (OP)
* Massive logic overhaul to make settings work as expected
## 15.1.0
* Make it so alternate award logic won't be triggered by non-alternate command users
* If an invalid alternate command is used (eg !awarded, .awarding), then no comment will be left on the comment
* Make it so that there must be a space between the alternate command and the u/ for it to trigger an alternate award
## 15.0.1
* Optimize post restriction removal notifications (previously would only ever send one to the user)
* Make awards count properly in relation to restriction
## 15.0.0
* Make it so that a user will actually have their post restriction removed when they should
* Add a setting for how to notify the user when their restriction is removed
## 14.1.0
* Make `{{awardeePage}}` link to the user page (incorrect formatting previously)
## 14.0.1
* Add `{{permalink}}` to Supported Placeholders list on Subsequent Post Restriction Message
## 14.0.0
* Add `{{title}}` placeholder to be usable on Subsequent Post Restriction Message
* Fix restriction logic to actually remove it when enough points are awarded
## 13.9.0
* Change Received Table to only display date and submission with name and link to the submission
## 13.8.0
* Add message informing the user if their alternate command contains a "u/" that is too short or too long (must be 3-21 characters to be valid)
* Add message to inform the user if their alternate command doesn't contain a "u/" at all
* If alternate command doesn't contain a "u/", or the user provided is too short or long, don't award the awardee user
## 13.7.0
* Make it so individual user pages are created and add initial content on page creation (ie initial award for both the awarder and awardee)
* User pages display amount of awards received and given to/by users
* User pages update as people award and receive awards
## 13.6.1
* Make Mod Award Success and Fail notification settings have a default value of "No Notification"
## 13.6.0
* Make settings more logical and categorized based on what they are for (mainly applies to Moderator/Trusted User Settings)
* Allow Trusted Users to use the "Mod Award Command"
* Notify non-Trusted Users/non-moderators that they don't have permission to use the command
* Make it so mod awarding and related notifications work
## 13.5.0
* Make it so more than one user can be awarded on a post with the alternate command
* Make it so the above feature works as intended (previously had weird behavior)
## 13.4.0
* Put "Subsequent Post Restriction Message" after "Initial Post Restriction Message"
* Make "Awards required to create new posts" allow a value of 0
* If "Awards required to create new posts" is set to 0, post restriction will be disabled
## 13.3.2
* Add a message for subsequent posts if a user is restricted
* Remove "How to notify OP on post restriction" setting as it is unused
* Make the bot remove the new posts if OP has a post restriction
* Stop bot from messaging users about their post restriction/award status
## 13.3.1
* Update README to reflect that the alt command can be used once per username per post instead of once per post
## 13.3.0
* Make it so the alternate command can only be used once per username per post
## 13.2.1
* Add symbol, leaderboard, and total placeholders to "Alternate Command Success Message"
## 13.2.0
* Notify users that an award command as a top-level comment isn't allowed
* Change option in LeaderboardMode to say "Default settings for wiki" instead of "public"
* Make the bot actually work with award commands when trying to award specific users
## 13.1.2
* Display the entry instead of a 0 or 1 to inform the user changing the score of what the new score is when manually setting a user's score
## 13.1.1
* Remove AwardRequirementMessage as it isn't used
## 13.1.0
* Make it so an alt command can be used (a command that can be run a bot for example) where you can award points to individual users without the need for awarding the user a point on their comment
* Alt command MUST use an existing trigger word and can award users whether the 'u/' is contained or not
## 13.0.1
* Update help page to use the old reddit version of the page
## 13.0.0
* Make point setting actually update the redisKey for the user so that their score is actually updated instead of just saying it is
## 12.3.0
* Make it so users are informed in private messages if they use alt text (`this`), spoiler text(>!this!<), or quote text(> this) when using an award command
* Make it so users can stop the bot from informing them of using these spoiler types (must be done on individual types as they are used)
## 12.2.0
* Made leaderboard links using the {{leaderboard}} placeholder link to the Old Reddit version of that link (New Reddit can be weird with wiki pages not being created or displayed)
* Simplify leaderboard logic
## 12.1.0
* Make it so users can use a link to their subreddit's discord
* Simplify wiki page declaration for specifying what page explains the point system (no longer requires full link)
* Add setting to set a default message to send on OP's first post if point awarding is required for OPs (cannot be empty even if point awarding isn't required)
* If point awarding is required, the above message will be pinned on OP's post
## 13.0.0
* Reimplement code to properly edit the leaderboard wiki page
## 12.0.0
* Remove {{flair}} placeholder from being usable in the award requirement message
## 11.0.0
* Make it so that it can be toggled whether or not mods have the award requirement associated with them if point awarding is required
## 10.0.0
* Make it so that a user's flair can be set to force them to award points on their own post before being allowed to make new posts
* Add a toggle for whether or not to enable the feature mentioned above
* Make it possible to permalink to the author's most recent valid post
* Make it possible for moderators to remove the post restriction from a user
* Allow a template to tell the user they must award points on their most recent valid post to remove the restricted posting flair
* Make a customizable message that the bot will send on new posts to inform users of how the restriction system works
## 9.0.0
* Make it so a user can only receive a point once per comment
## 8.0.0
* Make it so a user's score can be set to 0
* Update code so that the leaderboard will be set and updated when a user receives a point or their score is manually updated
## 7.0.1
* Forgot to save README (oops!)
## 7.0.0
* Make it so the comment made by the bot on the custom post can be locked or unlocked by the person making the post in the post UI
## 6.0.0
* Lock the comment made by the bot on the leaderboard custom post
## 5.0.0
* Make it possible to create a leaderboard post that can be refreshed by anyone at any time if a user presses the refresh button
* Append a message to leaderboard custom post that informs the user how to refresh the data if it doesn't appear for them
## 4.0.0
* Make it so comments with trigger commands that are in spoiler text won't trigger
## 3.0.0
* Make it so comments with trigger commands that are in a quote or alt text block won't trigger
## 2.0.0
* Make it so non-trigger comments won't trigger the bot's responses
## 0.0.28
* Make it so the bot doesn't lock its comments on responses
## 0.0.27
* Fix formatting with where the "how to award points" message appears
## 0.0.26
* Move "how to award points" message to top of leaderboard wiki page
## 0.0.25
* Make it so that leaderboard will dynamically update if a user's score changes
* Put in the above patch note for 0.0.24
## 0.0.23
* Properly implement manual score setting
## 0.0.22
* Remove deny command (can't get it to work)
## 0.0.21
* Update to most recent devvit version
## 0.0.20
* Update to try and publish publicly
* Remove unnecessary/unused files
## 0.0.19
* Remove manual point setting (can't get it to work)
## 0.0.18
* Make it so that backup and restore methods aren't available to mods
## 0.0.17
* Remove unused code
* Remove incorrect information from README
## 0.0.15
* Add and implement various components to further expand on what the bot can do
* Make it so the bot can't be awarded
* Make it so non-superusers and non-mods can't use the mod award command
* Remove leaderboard post (can't get it to accurately display users' scores)
## 0.0.14
* Try to make the leaderboard post accurately display the top scoring users
## 0.0.13
* Make it so only the all time leaderboard appears (can't figure out how to do every leaderboard)
* Make it so that flair is properly set
* Make it so that leaderboard doesn't link to individual user pages anymore
* Leaderboard now uses user flair to update the leaderboard
## 0.0.12
* Update README to be more accurate
## 0.0.11
* Fix incorrect version number for 0.0.10
## 0.0.10
* Remove daily, weekly, monthly, and yearly leaderboards for now to try and fix it.
## 0.0.9
* Make it so that users can select if they use an all-time leaderboard only or daily, weekly, monthly, yearly, and all-time leaderboards (this part is a WIP).
## 0.0.8
* Make it so the bot can actually send the user messages
* Improve code for functionality
* Make it so the symbol can be added to a user's flair if a symbol is specified
## 0.0.7
* Fixed a typo in v0.0.6 (used TheRepBot instead of reputatorbot in acknowledgements)
## 0.0.6
* Kept bits of code from TheRepBot while implementing custom code
* Set up a baseline for what should be used
* Implemented daily, weekly, monthly, yearly, and alltime leaderboards
* Made code work as intended as much as possible
* Note that this bot's source code has changed since this README/project was first created and is why these notes may seem weird with what the code shows
## 0.0.5
* Add more customizability to various messages
* Allow awards to be allowed/not on unflaired posts as specified by app 
* Add more options to customizability
* Make it so that various placeholders work and the scoreboard appears as intended
* NOTE: THE SCOREBOARD IS BUGGY AND STILL A WORK-IN-PROGRESS
## 0.0.2
* Improved text explanations for what various entries are for
## 0.0.1
* Getting base code out