"""Experimental model format and synthetic-data tests; not an accuracy gate."""
import json

import numpy as np
import pytest
from sklearn.ensemble import GradientBoostingClassifier

from melodify.legato_model import FEATURES, export_model, features, predict, synthetic_examples


def test_features_are_finite_at_clip_boundaries():
    y = np.zeros(1000)
    for onset in (0.0, 0.03, 2.0):
        values = features(y, 22050, onset, 60, 62, .3, .3, .8, .7)
        assert values.shape == (len(FEATURES),)
        assert np.isfinite(values).all()
    with pytest.raises(ValueError):
        features(np.array([np.nan]), 22050, 0, 60, 62, .3, .3, .8, .7)


def test_synthetic_examples_reproducible_and_balanced():
    a = list(synthetic_examples(6, seed=42))
    b = list(synthetic_examples(6, seed=42))
    assert [label for _, label in a] == [1, 0, 1, 0, 1, 0]
    for (x, _), (y, _) in zip(a, b):
        np.testing.assert_allclose(x, y)


def test_exported_trees_match_sklearn(tmp_path):
    rng = np.random.default_rng(8)
    x = rng.normal(size=(100, len(FEATURES)))
    labels = (x[:, 0] + x[:, 1] > 0).astype(int)
    model = GradientBoostingClassifier(n_estimators=8, max_depth=2, random_state=0).fit(x, labels)
    path = tmp_path / 'model.json'
    export_model(model, path)
    portable = json.loads(path.read_text(encoding='utf-8'))
    np.testing.assert_allclose([predict(portable, row) for row in x], model.predict_proba(x)[:, 1], atol=1e-12)
    with pytest.raises(ValueError):
        predict(portable, np.zeros(2))


def test_opt_in_hfc_suppresses_reattack_and_defaults_stay_off():
    from melodify.pipeline import FPS, Note, PipelineConfig, tag_legato

    default = PipelineConfig()
    assert not default.legato_hfc and not default.legato_model
    times = np.arange(50) / FPS
    band = np.ones(100)
    band[10:] = 1000
    def notes():
        return [Note(0, 10, 60, .8), Note(10, 20, 62, .8)]
    baseline = tag_legato(notes(), np.array([]), default, hfc=band, times=times)
    assert baseline[1].tag == 'h'
    result = tag_legato(notes(), np.array([]), PipelineConfig(legato_hfc=True), hfc=band, times=times)
    assert result[1].tag is None


def test_classifier_respects_direction_and_unplayable_pairs():
    from melodify.pipeline import FPS, Note, PipelineConfig, _tag_legato_model

    # Portable tree-free model with a high base score is deterministic.
    model = {'version': 1, 'features': FEATURES, 'base': 2, 'learning_rate': .1, 'trees': []}
    times = np.arange(50) / FPS
    notes = [Note(0, 10, 64, .8), Note(10, 20, 62, .8, tag='p', legato_conf=.8), Note(20, 30, 70, .8)]
    _tag_legato_model(notes, PipelineConfig(), [60], 10, np.zeros(22050), 22050, times, model)
    assert notes[1].tag == 'p'  # agreeing classifier keeps the rule tag and its confidence
    assert notes[1].legato_conf == .8
    assert notes[2].tag is None  # step exceeds the allowed legato range


def test_classifier_is_fail_closed_never_adds_and_can_veto():
    from melodify.pipeline import FPS, Note, PipelineConfig, _tag_legato_model

    times = np.arange(50) / FPS
    accept = {'version': 1, 'features': FEATURES, 'base': 2, 'learning_rate': .1, 'trees': []}
    untagged = [Note(0, 10, 64, .8), Note(10, 20, 62, .8)]
    _tag_legato_model(untagged, PipelineConfig(), [60], 10, np.zeros(22050), 22050, times, accept)
    assert untagged[1].tag is None  # uncalibrated scores never add an H/P below legato_min_conf

    reject = {'version': 1, 'features': FEATURES, 'base': -2, 'learning_rate': .1, 'trees': []}
    tagged = [Note(0, 10, 64, .8), Note(10, 20, 62, .8, tag='p', legato_conf=.8)]
    _tag_legato_model(tagged, PipelineConfig(), [60], 10, np.zeros(22050), 22050, times, reject)
    assert tagged[1].tag is None and tagged[1].legato_conf is None


def test_classifier_cannot_restore_hfc_or_corroborated_reattack():
    from melodify.pipeline import FPS, Note, PipelineConfig, _tag_legato_model

    model = {'version': 1, 'features': FEATURES, 'base': 2, 'learning_rate': .1, 'trees': []}
    times = np.arange(50) / FPS
    band = np.ones(100)
    band[10:] = 1000
    def notes():
        return [Note(0, 10, 60, .8), Note(10, 20, 62, .8)]
    result = notes()
    _tag_legato_model(result, PipelineConfig(legato_hfc=True), None, None,
                      np.zeros(22050), 22050, times, model, hfc=band)
    assert result[1].tag is None
    result = notes()
    _tag_legato_model(result, PipelineConfig(), None, None, np.zeros(22050), 22050,
                      times, model, onsets=np.array([10]), reattack=np.array([10]))
    assert result[1].tag is None


def test_classifier_missing_corrupt_or_disabled_falls_back(tmp_path, caplog):
    from melodify.pipeline import PipelineConfig, _load_legato_classifier

    path = tmp_path / 'bad.json'
    path.write_text('{broken', encoding='utf-8')
    assert _load_legato_classifier(PipelineConfig(legato_model_path=str(path))) is None
    assert not caplog.records  # disabled means no attempt to read an artifact
    assert _load_legato_classifier(PipelineConfig(legato_model=True, legato_model_path=str(path))) is None
    assert _load_legato_classifier(PipelineConfig(legato_model=True, legato_model_path=str(tmp_path / 'missing'))) is None
    invalid = {'version': 1, 'features': FEATURES, 'base': 0, 'learning_rate': .1,
               'trees': [{'left': [0], 'right': [0], 'feature': [0], 'threshold': [0], 'value': [0]}]}
    path.write_text(json.dumps(invalid), encoding='utf-8')
    assert _load_legato_classifier(PipelineConfig(legato_model=True, legato_model_path=str(path))) is None
    invalid['trees'] = []
    invalid['learning_rate'] = '0.1'
    path.write_text(json.dumps(invalid), encoding='utf-8')
    assert _load_legato_classifier(PipelineConfig(legato_model=True, legato_model_path=str(path))) is None
    invalid['learning_rate'] = .1
    invalid['trees'] = [{'left': [-1], 'right': [-1], 'feature': [-2], 'threshold': ['0.1'], 'value': [0]}]
    path.write_text(json.dumps(invalid), encoding='utf-8')
    assert _load_legato_classifier(PipelineConfig(legato_model=True, legato_model_path=str(path))) is None
    assert len(caplog.records) == 5
