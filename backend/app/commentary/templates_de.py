"""German commentary templates: event key -> variants (same coverage as templates_it).

Spoken times arrive in the nominative ("eine Minute und zwölf ..."), so no variant puts a
time after a preposition; positions are inflected for "den {position} Platz". Names get no
pronoun: the driver may be anybody.
"""

LANGUAGE_NAME = "German"

TEMPLATES: dict[str, list[str]] = {
    "race_started": [
        "Grünes Licht! Los geht's!",
        "Und ab geht die Post! Vollgas!",
        "Die Ampel ist aus, das Rennen läuft!",
        "Start frei! Jetzt zählt's!",
    ],
    "lap_completed": [
        "{name} ist über die Linie: {lap_time}.",
        "Runde {lap} für {name}, {lap_time}.",
        "Wieder eine Runde für {name}: {lap_time}.",
        "Und da kommt {name}: {lap_time}.",
    ],
    "leader_lap": [
        "{name} führt, Runde {lap}: {lap_time}.",
        "Vorne fährt {name}: {lap_time}.",
        "{name} gibt den Ton an, {lap} Runden sind geschafft.",
        "An der Spitze weiter {name}, zuletzt {lap_time}.",
    ],
    "final_lap": [
        "Letzte Runde! {name} liegt vorn!",
        "Noch eine Runde, {name} führt!",
        "Letzte Runde, jetzt gilt's! {name} ist in Führung.",
    ],
    "best_lap_overall": [
        "Schnellste Runde für {name}: {lap_time}!",
        "{name} setzt die Bestzeit: {lap_time}!",
        "Was für eine Runde von {name}: {lap_time}, Bestzeit!",
        "Keiner war bisher schneller: {name}, {lap_time}!",
    ],
    "best_lap_personal": [
        "{name} wird schneller: {lap_time}.",
        "Persönliche Bestzeit für {name}, {lap_time}.",
        "So schnell war {name} bisher noch nicht: {lap_time}.",
    ],
    "sector_best": [
        "{name} mit Bestzeit in Sektor {sector}!",
        "Lila Sektor {sector} für {name}!",
        "Keiner ist schneller durch Sektor {sector} als {name}!",
        "Sektor {sector} gehört {name}, Bestzeit!",
        "Starker Sektor {sector} von {name}!",
    ],
    "sector_personal": [
        "{name} legt in Sektor {sector} zu.",
        "Persönliche Bestzeit für {name} in Sektor {sector}.",
        "{name} ist in Sektor {sector} schneller unterwegs.",
    ],
    "track_record": [
        "Neuer Bahnrekord! {name}: {lap_time}! {holder} hatte {previous_time}.",
        "Der Bahnrekord ist gefallen! {name} fährt {lap_time}, bisher {holder}: {previous_time}!",
        "Bahnrekord für {name}: {lap_time}!",
        "{name} holt den Bahnrekord: {lap_time}! So schnell war hier noch niemand!",
        "{name} schreibt Bahngeschichte: {lap_time}!",
    ],
    "position_change": [
        "{name} zieht an {passed} vorbei auf den {position} Platz!",
        "Überholt! {name} geht an {passed} vorbei!",
        "{name} schnappt sich den {position} Platz von {passed}!",
        "{name} macht einen Platz gut und holt sich den {position} Platz!",
        "Was für ein Manöver! {name} fährt auf den {position} Platz vor.",
    ],
    "pit_entry": [
        "{name} biegt in die Box ab.",
        "Boxenstopp für {name}.",
        "{name} kommt an die Box.",
    ],
    "pit_exit": [
        "{name} verlässt die Box.",
        "{name} ist raus aus der Box und wieder auf der Strecke!",
        "Getankt! {name} fährt mit Tankstand {fuel} weiter.",
        "{name} ist zurück im Rennen.",
    ],
    "low_fuel": [
        "Achtung, bei {name} ist der Tank fast leer!",
        "Bei {name} wird der Sprit knapp, Tankstand {fuel}.",
        "{name} fährt auf Reserve, Zeit zum Tanken!",
    ],
    "race_finished": [
        "Zielflagge! {winner} gewinnt!",
        "Das war's! {winner} holt den Sieg!",
        "Starker Sieg für {winner}, Platz zwei geht an {second}!",
        "Das Rennen ist vorbei, der Sieg geht an {winner}!",
    ],
    "race_stopped": [
        "Rennen abgebrochen! {winner} lag vorn.",
        "Hier ist vorzeitig Schluss, {winner} war in Führung.",
        "Abbruch! An der Spitze lag {winner}.",
        "Abbruch, hier ist vorzeitig Schluss.",
        "Das Rennen ist abgebrochen.",
    ],
    "finishing_time_up": [
        "Die Zeit ist um! Fahrt eure Runde noch zu Ende!",
        "Zeit abgelaufen! Bringt die Runde noch ins Ziel!",
        "Schluss, die Zeit ist um! Diese Runde zählt noch!",
    ],
    "finishing_leader_home": [
        "{winner} ist im Ziel! Fahrt eure Runde noch zu Ende!",
        "Zielflagge für {winner}! Alle anderen fahren ihre Runde noch fertig!",
        "Die Spitze ist im Ziel! Bringt eure Runde noch nach Hause!",
        "Die Zielflagge ist draußen! Diese Runde zählt noch!",
    ],
    "finishing_last_lap": [
        "Gleich ist Schluss! Fahrt eure Runde noch zu Ende!",
        "Letzte Chance! Diese Runde zählt noch!",
        "Die Session endet, bringt eure Runde noch ins Ziel!",
    ],
    "driver_assigned": [
        "{name} übernimmt Auto {car}.",
        "Auto {car} geht an {name}.",
        "Am Regler von Auto {car}: {name}.",
    ],
    "car_paired": [
        "{name} ist startklar auf Regler {controller}.",
        "Regler {controller} ist mit {name} verbunden.",
        "{name} hört auf Regler {controller}.",
    ],
    "idle": [
        "Ruhe auf der Bahn. Wer traut sich als Nächstes?",
        "Alles still hier, die Motoren warten.",
        "Keiner auf der Strecke? Wer hat Lust auf ein Rennen?",
    ],
    # ---- event mode: false start (by action; with / without the car) and session end
    "false_start_warn": [
        "Fehlstart! {name} war zu früh dran!",
        "{name} fährt zu früh los, das ist ein Fehlstart!",
        "Nicht so eilig, {name}! Fehlstart!",
    ],
    "false_start_anon": [
        "Fehlstart! Da war jemand zu früh dran!",
        "Zu früh! Der Start ist abgebrochen!",
        "Fehlstart, alle zurück an die Linie!",
    ],
    "false_start_penalty": [
        "Fehlstart von {name}: {penalty} Strafe!",
        "{name} war zu früh dran, das macht {penalty} Strafe!",
        "Das wird teuer für {name}: Fehlstart, {penalty} Strafe!",
    ],
    "false_start_restart": [
        "Fehlstart von {name}! Wir starten neu!",
        "{name} war zu früh dran, der Start wird wiederholt!",
        "Zu früh, {name}! Zurück an die Linie, neuer Start!",
    ],
    "false_start_restart_anon": [
        "Fehlstart! Der Start wird wiederholt!",
        "Zu früh! Zurück an die Linie, wir starten neu!",
        "Start abgebrochen, gleich geht die Ampel wieder an!",
    ],
    "session_finished": [
        "{session} ist vorbei: {winner} gewinnt!",
        "Zielflagge! {winner} gewinnt, Platz zwei für {second}!",
        "Das Rennen ist gelaufen, der Sieg geht an {winner}!",
        "Das war's! {winner} holt sich den Sieg!",
    ],
    "practice_finished": [
        "{session} ist vorbei, {winner} war am schnellsten!",
        "Training beendet: Bestzeit für {winner}!",
        "Das Training ist vorbei, {winner} steht ganz oben!",
    ],
    "qualifying_finished": [
        "Das Qualifying ist vorbei: Pole Position für {winner}!",
        "{winner} holt die Pole! Daneben startet {second}!",
        "Die Pole Position geht an {winner}!",
        "{session} ist vorbei, {winner} startet von ganz vorn!",
    ],
    # ---- incidents: a car is off the track (a variant with {sector} needs the Check Lanes)
    "incident_started": [
        "{name} ist rausgeflogen! Bitte wieder einsetzen!",
        "Pech für {name}, das Auto steht!",
        "Abflug von {name}, gelbe Flagge!",
        "Achtung! {name} ist in Sektor {sector} abgeflogen!",
        "Gelbe Flagge in Sektor {sector}, {name} ist raus!",
    ],
    "incident_again": [
        "{name} ist schon wieder raus, Abflug Nummer {count}!",
        "Und wieder {name}! Abflug Nummer {count}!",
        "{name} fliegt noch mal ab, das ist Nummer {count}!",
        "Abflug Nummer {count} in Sektor {sector}: {name} ist wieder raus!",
    ],
    "incident_cleared": [
        "{name} ist wieder auf der Strecke!",
        "Und {name} fährt wieder!",
        "Weiter geht's für {name}.",
        "Freie Fahrt, {name} ist zurück!",
    ],
    "pit_missed": [
        "{name} hat den Pflichtstopp ausgelassen, {penalty} Strafe!",
        "Kein Boxenstopp von {name}, das kostet {penalty}!",
        "Bei {name} fehlt ein Pflichtstopp, plus {penalty}.",
    ],
    "fuel_strategy": [
        "{name} muss bis Runde {lap} tanken, der Sprit reicht nicht.",
        "Strategie für {name}: Boxenstopp bis spätestens Runde {lap}.",
        "Ohne Tanken kommt {name} nicht ins Ziel, spätestens in Runde {lap} an die Box.",
    ],
}

STATIC_FIELDS = frozenset(
    {"name", "winner", "second", "passed", "holder", "sector", "car", "session"}
)
