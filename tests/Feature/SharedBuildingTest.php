<?php

namespace Tests\Feature;

use App\Models\Building;
use App\Models\Department;
use App\Models\Node;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Two colleges in one building co-own it: either dean edits the building and its corridors, each runs
 * only its own college's rooms. An office housed in someone else's building runs only its own rooms.
 */
class SharedBuildingTest extends TestCase
{
    use RefreshDatabase;

    private Building $building;

    private Department $owner;

    private Department $guest;

    protected function setUp(): void
    {
        parent::setUp();
        $this->owner = Department::factory()->create(['name' => 'CAIS']);
        $this->guest = Department::factory()->create(['name' => 'CSWCD']);
        $this->building = Building::factory()->create(['department_id' => $this->owner->id]);
        $this->building->sharedDepartments()->attach($this->guest);
    }

    private function dean(Department $department): User
    {
        return User::factory()->create(['role' => 'faculty', 'department_id' => $department->id]);
    }

    /** @return array{latitude: float, longitude: float} */
    private function inside(): array
    {
        $p = $this->building->polygon;

        return ['latitude' => ($p[0]['lat'] + $p[2]['lat']) / 2, 'longitude' => ($p[0]['lng'] + $p[2]['lng']) / 2];
    }

    private function node(Department $department, array $overrides = []): Node
    {
        return Node::create([
            'name' => 'Room', 'type' => 'location', 'path_type' => 'inside', 'floor_level' => 0,
            'building_id' => $this->building->id, 'department_id' => $department->id, ...$this->inside(), ...$overrides,
        ]);
    }

    public function test_the_sharing_dean_places_rooms_filed_under_their_own_college(): void
    {
        Sanctum::actingAs($this->dean($this->guest));

        $this->postJson('/api/nodes', ['name' => 'Dean of CSWCD', 'type' => 'location', 'path_type' => 'inside', ...$this->inside()])
            ->assertCreated()
            ->assertJsonPath('building_id', $this->building->id)
            ->assertJsonPath('department_id', $this->guest->id);
    }

    public function test_each_dean_edits_only_their_own_college_rooms(): void
    {
        $ownerRoom = $this->node($this->owner);
        $guestRoom = $this->node($this->guest);
        $corridor = $this->node($this->owner, ['type' => 'route', 'name' => null]);

        Sanctum::actingAs($this->dean($this->guest));
        $this->putJson("/api/nodes/{$guestRoom->id}", ['name' => 'CSWCD Faculty'])->assertOk();
        $this->putJson("/api/nodes/{$ownerRoom->id}", ['name' => 'Taken'])->assertForbidden();
        // The corridors are both colleges'.
        $this->putJson("/api/nodes/{$corridor->id}", ['elevation' => 1])->assertOk();
        $this->getJson('/api/nodes')->assertOk()->assertJsonCount(3);

        Sanctum::actingAs($this->dean($this->owner));
        $this->putJson("/api/nodes/{$ownerRoom->id}", ['name' => 'CAIS Faculty'])->assertOk();
        $this->putJson("/api/nodes/{$guestRoom->id}", ['name' => 'Taken'])->assertForbidden();
    }

    public function test_both_colleges_edit_the_building_but_a_housed_office_does_not(): void
    {
        Sanctum::actingAs($this->dean($this->guest));
        $this->putJson("/api/buildings/{$this->building->id}", ['name' => 'Renamed', 'doors' => []])->assertOk();

        $office = Department::factory()->office()->create();
        $this->building->sharedDepartments()->attach($office);
        Sanctum::actingAs($this->dean($office));
        $this->putJson("/api/buildings/{$this->building->id}", ['name' => 'Taken'])->assertForbidden();
    }

    public function test_the_sharing_dean_can_run_stairs_from_their_room_to_the_corridor(): void
    {
        $corridor = $this->node($this->owner, ['type' => 'route', 'name' => null]);
        $room = $this->node($this->guest, ['floor_level' => 1]);

        Sanctum::actingAs($this->dean($this->guest));
        $this->postJson('/api/node-links', ['node_a_id' => $corridor->id, 'node_b_id' => $room->id])->assertCreated();
    }

    public function test_only_an_admin_shares_a_building_and_never_with_its_owner(): void
    {
        $other = Department::factory()->create();

        Sanctum::actingAs($this->dean($this->owner));
        $this->putJson("/api/buildings/{$this->building->id}", ['shared_department_ids' => [$other->id]])->assertForbidden();

        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));
        $this->putJson("/api/buildings/{$this->building->id}", ['shared_department_ids' => [$this->owner->id, $other->id]])
            ->assertOk()
            ->assertJsonCount(1, 'shared_departments')
            ->assertJsonPath('shared_departments.0.id', $other->id);
    }

    public function test_a_housed_office_sets_only_its_own_offices_outside_doors(): void
    {
        $this->guest = Department::factory()->office()->create();
        $this->building->sharedDepartments()->attach($this->guest);
        $p = $this->building->polygon;
        $wall = fn (float $t): array => ['lat' => $p[0]['lat'] + ($p[1]['lat'] - $p[0]['lat']) * $t, 'lng' => $p[0]['lng'] + ($p[1]['lng'] - $p[0]['lng']) * $t];
        $entrance = $wall(0.2);
        $this->building->update(['doors' => [$entrance]]);
        $guestRoom = $this->node($this->guest);
        $ownerRoom = $this->node($this->owner);

        Sanctum::actingAs($this->dean($this->guest));
        $this->putJson("/api/buildings/{$this->building->id}", ['doors' => [$entrance, $wall(0.6) + ['node_id' => $guestRoom->id]]])
            ->assertOk()
            ->assertJsonCount(2, 'doors');
        // Not the building's entrance, another college's office, or anything but the doors.
        $this->putJson("/api/buildings/{$this->building->id}", ['doors' => [$wall(0.6) + ['node_id' => $guestRoom->id]]])->assertForbidden();
        $this->putJson("/api/buildings/{$this->building->id}", ['doors' => [$entrance, $wall(0.6) + ['node_id' => $guestRoom->id], $wall(0.8) + ['node_id' => $ownerRoom->id]]])->assertForbidden();
        $this->putJson("/api/buildings/{$this->building->id}", ['name' => 'Renamed', 'doors' => [$entrance]])->assertForbidden();
        $this->assertCount(2, $this->building->fresh()->doors);
    }

    public function test_offices_in_a_building_nobody_owns_run_their_rooms_and_its_entrances(): void
    {
        $admin = Building::factory()->create(['department_id' => null, 'category' => 'office']);
        $admin->sharedDepartments()->attach($this->guest);
        $p = $admin->polygon;

        Sanctum::actingAs($this->dean($this->guest));
        $this->putJson("/api/buildings/{$admin->id}", ['doors' => [['lat' => $p[0]['lat'], 'lng' => ($p[0]['lng'] + $p[1]['lng']) / 2]]])->assertOk();
        $this->postJson('/api/nodes', [
            'name' => 'Scholarship Office', 'type' => 'location', 'path_type' => 'inside',
            'latitude' => ($p[0]['lat'] + $p[2]['lat']) / 2, 'longitude' => ($p[0]['lng'] + $p[2]['lng']) / 2,
        ])->assertCreated()->assertJsonPath('building_id', $admin->id);
    }

    public function test_handing_the_building_over_leaves_the_sharing_college_its_rooms(): void
    {
        $guestRoom = $this->node($this->guest);
        $ownerRoom = $this->node($this->owner);
        $newOwner = Department::factory()->create();

        Sanctum::actingAs(User::factory()->create(['role' => 'admin']));
        $this->putJson("/api/buildings/{$this->building->id}", ['department_id' => $newOwner->id])->assertOk();

        $this->assertSame($this->guest->id, $guestRoom->fresh()->department_id);
        $this->assertSame($newOwner->id, $ownerRoom->fresh()->department_id);
    }
}
