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
 * Two colleges in one building: the owner's dean runs the building and its corridors, the sharing
 * college's dean only its own rooms in it, and neither touches the other's rooms.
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
        $this->deleteJson("/api/nodes/{$corridor->id}")->assertForbidden();
        // ...but sees the whole building, corridors included, to join its rooms to them.
        $this->getJson('/api/nodes')->assertOk()->assertJsonCount(3);

        Sanctum::actingAs($this->dean($this->owner));
        $this->putJson("/api/nodes/{$ownerRoom->id}", ['name' => 'CAIS Faculty'])->assertOk();
        $this->putJson("/api/nodes/{$guestRoom->id}", ['name' => 'Taken'])->assertForbidden();
    }

    public function test_the_sharing_dean_cannot_edit_the_building_itself(): void
    {
        Sanctum::actingAs($this->dean($this->guest));

        $this->putJson("/api/buildings/{$this->building->id}", ['name' => 'Renamed'])->assertForbidden();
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
