<?php

namespace Tests\Feature;

use App\Models\CampusObject;
use App\Models\User;
use App\Services\MapSnapshot;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class CampusObjectTest extends TestCase
{
    use RefreshDatabase;

    public function test_admin_places_changes_and_removes_a_tree(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $id = $this->postJson('/api/campus-objects', [
            'kind' => 'tree', 'latitude' => 6.91, 'longitude' => 122.07, 'height_m' => 7, 'width_m' => 6, 'form' => 'canopy', 'seed' => 42,
        ])->assertCreated()->assertJsonPath('form', 'canopy')->json('id');

        $this->putJson("/api/campus-objects/{$id}", ['height_m' => 9.5, 'seed' => 7])
            ->assertOk()->assertJsonPath('height_m', 9.5)->assertJsonPath('seed', 7);

        $this->deleteJson("/api/campus-objects/{$id}")->assertOk();
        $this->assertDatabaseMissing('campus_objects', ['id' => $id]);
    }

    public function test_a_parking_lot_can_be_large(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $this->postJson('/api/campus-objects', ['kind' => 'parking', 'latitude' => 6.91, 'longitude' => 122.07, 'width_m' => 30, 'length_m' => 60, 'rotation_deg' => 45])
            ->assertCreated()->assertJsonPath('kind', 'parking');
        $this->postJson('/api/campus-objects', ['kind' => 'parking', 'latitude' => 6.91, 'longitude' => 122.07, 'width_m' => 120])
            ->assertUnprocessable()->assertJsonValidationErrors('width_m');
    }

    public function test_a_parking_lot_can_store_different_car_models_in_marked_stalls(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $id = $this->postJson('/api/campus-objects', [
            'kind' => 'parking',
            'latitude' => 6.91,
            'longitude' => 122.07,
            'width_m' => 16,
            'length_m' => 20,
            'parking_cars' => [
                ['type' => 'sedan', 'stall' => 0],
                ['type' => 'pickup', 'stall' => 7],
            ],
        ])->assertCreated()->assertJsonPath('parking_cars.0.type', 'sedan')->json('id');

        $this->putJson("/api/campus-objects/{$id}", [
            'parking_cars' => [['type' => 'suv', 'stall' => 0]],
        ])->assertOk()->assertJsonPath('parking_cars.0.type', 'suv');

        $this->getJson('/api/map-data')->assertOk()->assertJsonPath('objects.0.parking_cars.0.type', 'suv');
    }

    public function test_parking_car_models_and_stalls_are_validated(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $this->postJson('/api/campus-objects', [
            'kind' => 'parking', 'latitude' => 6.91, 'longitude' => 122.07,
            'parking_cars' => [['type' => 'motorcycle', 'stall' => 0]],
        ])->assertUnprocessable()->assertJsonValidationErrors('parking_cars.0.type');
    }

    public function test_only_a_tree_keeps_a_form(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $this->postJson('/api/campus-objects', ['kind' => 'bench', 'latitude' => 6.91, 'longitude' => 122.07, 'form' => 'round'])
            ->assertCreated()->assertJsonPath('form', null);
    }

    public function test_kind_form_and_sizes_are_validated(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $this->postJson('/api/campus-objects', ['kind' => 'statue', 'latitude' => 6.91, 'longitude' => 122.07])
            ->assertUnprocessable()->assertJsonValidationErrors('kind');
        $this->postJson('/api/campus-objects', ['kind' => 'tree', 'latitude' => 6.91, 'longitude' => 122.07, 'form' => 'cube'])
            ->assertUnprocessable()->assertJsonValidationErrors('form');
        $this->postJson('/api/campus-objects', ['kind' => 'tree', 'latitude' => 6.91, 'longitude' => 122.07, 'height_m' => 400])
            ->assertUnprocessable()->assertJsonValidationErrors('height_m');
        $this->postJson('/api/campus-objects', ['kind' => 'gate'])
            ->assertUnprocessable()->assertJsonValidationErrors(['latitude', 'longitude']);
    }

    public function test_faculty_can_read_but_not_place_objects(): void
    {
        $tree = CampusObject::factory()->create();
        Sanctum::actingAs(User::factory()->create(['role' => 'faculty']));

        $this->getJson('/api/campus-objects')->assertOk()->assertJsonCount(1);
        $this->postJson('/api/campus-objects', ['kind' => 'tree', 'latitude' => 6.91, 'longitude' => 122.07])->assertForbidden();
        $this->putJson("/api/campus-objects/{$tree->id}", ['height_m' => 3])->assertForbidden();
        $this->deleteJson("/api/campus-objects/{$tree->id}")->assertForbidden();
    }

    public function test_objects_reach_students_and_visitors_with_the_map(): void
    {
        $tree = CampusObject::factory()->create(['seed' => 99]);
        CampusObject::factory()->gate()->create();

        $this->getJson('/api/map-data')->assertOk()
            ->assertJsonCount(2, 'objects')
            ->assertJsonPath('objects.0.id', $tree->id)
            ->assertJsonPath('objects.0.seed', 99);
        $this->assertSame(['tree', 'gate'], array_column(MapSnapshot::visitorPayload()['objects'], 'kind'));
    }

    public function test_a_gate_has_a_name_hours_access_and_a_guard_house_that_reach_the_public_map(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));
        $hours = ['mon' => [['06:00', '21:00']], 'sat' => [['07:00', '12:00']]];

        $id = $this->postJson('/api/campus-objects', [
            'kind' => 'gate', 'name' => '  Main Gate ', 'latitude' => 6.91, 'longitude' => 122.07,
            'opening_hours' => $hours, 'access' => 'everyone', 'guardhouse' => true,
        ])->assertCreated()
            ->assertJsonPath('name', 'Main Gate')
            ->assertJsonPath('guardhouse', true)
            ->assertJsonPath('opening_hours.mon.0', ['06:00', '21:00'])
            // Days left out are closed all day.
            ->assertJsonPath('opening_hours.sun', [])
            ->json('id');

        $gate = collect(MapSnapshot::visitorPayload()['objects'])->firstWhere('id', $id);
        $this->assertSame('Main Gate', $gate['name']);
        $this->assertSame('everyone', $gate['access']);
        $this->assertTrue($gate['guardhouse']);

        $this->putJson("/api/campus-objects/{$id}", ['access' => 'gatekeepers'])
            ->assertUnprocessable()->assertJsonValidationErrors('access');
        $this->putJson("/api/campus-objects/{$id}", ['opening_hours' => ['mon' => [['21:00', '06:00']]]])
            ->assertUnprocessable();
    }

    public function test_a_pond_is_drawn_as_an_outline_and_other_objects_have_none(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));
        $outline = [['lat' => 6.9101, 'lng' => 122.0701], ['lat' => 6.9102, 'lng' => 122.0703], ['lat' => 6.9100, 'lng' => 122.0704]];

        $this->postJson('/api/campus-objects', ['kind' => 'pond', 'latitude' => 6.9101, 'longitude' => 122.0702])
            ->assertUnprocessable()->assertJsonValidationErrors('polygon');
        $this->postJson('/api/campus-objects', ['kind' => 'pond', 'latitude' => 6.9101, 'longitude' => 122.0702, 'polygon' => array_slice($outline, 0, 2)])
            ->assertUnprocessable()->assertJsonValidationErrors('polygon');

        $id = $this->postJson('/api/campus-objects', ['kind' => 'pond', 'latitude' => 6.9101, 'longitude' => 122.0702, 'polygon' => $outline])
            ->assertCreated()->assertJsonPath('polygon.2.lng', 122.0704)->json('id');
        $this->putJson("/api/campus-objects/{$id}", ['seed' => 9])->assertOk()->assertJsonCount(3, 'polygon');
        $this->assertCount(3, collect(MapSnapshot::visitorPayload()['objects'])->firstWhere('id', $id)['polygon']);

        $this->postJson('/api/campus-objects', ['kind' => 'tree', 'latitude' => 6.91, 'longitude' => 122.07, 'polygon' => $outline])
            ->assertCreated()->assertJsonPath('polygon', null);
    }

    public function test_a_gate_has_a_style_and_an_arch_has_sign_text(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $id = $this->postJson('/api/campus-objects', [
            'kind' => 'gate', 'latitude' => 6.91, 'longitude' => 122.07,
            'style' => 'arch', 'sign_text' => ' WESTERN MINDANAO STATE UNIVERSITY ',
        ])->assertCreated()
            ->assertJsonPath('style', 'arch')
            ->assertJsonPath('sign_text', 'WESTERN MINDANAO STATE UNIVERSITY')
            ->json('id');

        $gate = collect(MapSnapshot::visitorPayload()['objects'])->firstWhere('id', $id);
        $this->assertSame('arch', $gate['style']);

        $this->putJson("/api/campus-objects/{$id}", ['style' => 'twin'])->assertOk()->assertJsonPath('style', 'twin');
        $this->putJson("/api/campus-objects/{$id}", ['style' => 'castle'])
            ->assertUnprocessable()->assertJsonValidationErrors('style');
        $this->postJson('/api/campus-objects', ['kind' => 'shed', 'latitude' => 6.91, 'longitude' => 122.07, 'style' => 'arch', 'sign_text' => 'x'])
            ->assertCreated()->assertJsonPath('style', null)->assertJsonPath('sign_text', null);
    }

    public function test_only_a_gate_keeps_gate_details(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));

        $this->postJson('/api/campus-objects', [
            'kind' => 'bench', 'name' => 'Bench', 'latitude' => 6.91, 'longitude' => 122.07,
            'access' => 'staff', 'guardhouse' => true, 'opening_hours' => ['mon' => [['08:00', '17:00']]],
        ])->assertCreated()
            ->assertJsonPath('name', null)
            ->assertJsonPath('access', null)
            ->assertJsonPath('guardhouse', false)
            ->assertJsonPath('opening_hours', null);
    }

    public function test_staff_cannot_name_or_change_a_gate(): void
    {
        $gate = CampusObject::factory()->create(['kind' => 'gate']);
        Sanctum::actingAs(User::factory()->create(['role' => 'faculty']));

        $this->putJson("/api/campus-objects/{$gate->id}", ['name' => 'My Gate'])->assertForbidden();
    }
}
